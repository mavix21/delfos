import {
  Address,
  nativeToScVal,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";
import { LedgerUnavailable, TradeRejected } from "./errors.ts";
import { Ledger } from "./ledger.ts";
import { AccountRelease, ContractId } from "./release.ts";
import { BTC_FACTORY, USDC_SAC, verifyMarket } from "./trade.ts";

const reader = {
  sponsor: AccountRelease.fields.sponsor.make(
    "GBOGAJJ6QEQKTO6LJ3T4GIU6DFLASSXA5EML6H5NPQQL4WXI65MLPHAK",
  ),
};

const RESOLVER = "CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5";
const ROUND_SECONDS = 300n;
const Dollars = Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n));
const Position = Schema.Struct({ yes: Dollars, no: Dollars });

const Opening = Schema.Struct({
  primary: Schema.Struct({
    price: Schema.BigInt.check(Schema.isGreaterThanBigInt(0n)),
    timestamp: Schema.BigInt,
  }),
});

const read = Effect.fn("read")(function* <S extends Schema.Top>(
  contract: string,
  method: string,
  arg: xdr.ScVal,
  schema: S,
) {
  const ledger = yield* Ledger;
  const answer = yield* ledger.read(reader.sponsor, contract, method, [arg]);

  if (Option.isNone(answer))
    return yield* new LedgerUnavailable({ request: method });

  return yield* Schema.decodeUnknownEffect(schema)(
    scValToNative(answer.value),
  ).pipe(Effect.mapError(() => new TradeRejected({ reason: "market" })));
});

export const currentRound = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const { closeTime } = yield* ledger.latest;
  const start = closeTime - (closeTime % ROUND_SECONDS);
  const time = nativeToScVal(start, { type: "u64" });

  const market = yield* read(
    BTC_FACTORY,
    "market_at",
    time,
    Schema.NullOr(ContractId),
  );

  const end = start + ROUND_SECONDS;

  if (market === null) return { end, market };

  const cutoff = yield* verifyMarket(reader, market);
  const { primary } = yield* read(RESOLVER, "fixing", time, Opening);

  if (cutoff !== end || primary.timestamp !== start)
    return yield* new TradeRejected({ reason: "market" });

  return { end, market, opening: primary.price };
});

export const holdings = Effect.fn("holdings")(function* (
  market: typeof ContractId.Type,
  account: typeof ContractId.Type,
) {
  const owner = Address.fromString(account).toScVal();
  const cash = yield* read(USDC_SAC, "balance", owner, Dollars);
  const position = yield* read(market, "position", owner, Position);

  return { cash, Yes: position.yes, No: position.no };
});

export { reader };
