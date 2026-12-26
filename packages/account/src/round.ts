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
import {
  BTC_FACTORY,
  type TradeIntent,
  USDC_SAC,
  verifyMarket,
} from "./trade.ts";

const reader = {
  sponsor: AccountRelease.fields.sponsor.make(
    "GBOGAJJ6QEQKTO6LJ3T4GIU6DFLASSXA5EML6H5NPQQL4WXI65MLPHAK",
  ),
};

export const RESOLVER =
  "CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5";

const ROUND_SECONDS = 300n;
const Dollars = Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n));
const Position = Schema.Struct({ yes: Dollars, no: Dollars });

const Opening = Schema.Struct({
  primary: Schema.Struct({
    price: Schema.BigInt.check(Schema.isGreaterThanBigInt(0n)),
    timestamp: Schema.BigInt,
  }),
});

const Resolution = Schema.Literals(["Yes", "No", "Void"]);

type Resolution = typeof Resolution.Type;

const State = Schema.Struct({
  finality: Schema.Union([
    Schema.Tuple([Schema.Literal("Open")]),
    Schema.Tuple([Schema.Literal("Final"), Schema.Tuple([Resolution])]),
  ]),
});

const Redeemed = Schema.Struct({ paid: Dollars });

const isContract = Schema.is(ContractId);

const LEDGERS_PER_SCAN = 10_000;
const SCAN_MARGIN = 10;
const HISTORY_SCANS = 6;

const decoded = <S extends Schema.Top>(value: xdr.ScVal, schema: S) =>
  Schema.decodeUnknownEffect(schema)(scValToNative(value)).pipe(
    Effect.mapError(() => new TradeRejected({ reason: "market" })),
  );

const read = Effect.fn("read")(function* <S extends Schema.Top>(
  contract: string,
  method: string,
  args: Array<xdr.ScVal>,
  schema: S,
) {
  const ledger = yield* Ledger;
  const answer = yield* ledger.read(reader.sponsor, contract, method, args);

  if (Option.isNone(answer))
    return yield* new LedgerUnavailable({ request: method });

  return yield* decoded(answer.value, schema);
});

export const currentRound = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const { closeTime } = yield* ledger.latest;
  const start = closeTime - (closeTime % ROUND_SECONDS);
  const time = nativeToScVal(start, { type: "u64" });

  const market = yield* read(
    BTC_FACTORY,
    "market_at",
    [time],
    Schema.NullOr(ContractId),
  );

  const end = start + ROUND_SECONDS;

  if (market === null) return { end, market };

  const cutoff = yield* verifyMarket(reader, market);
  const { primary } = yield* read(RESOLVER, "fixing", [time], Opening);

  if (cutoff !== end || primary.timestamp !== start)
    return yield* new TradeRejected({ reason: "market" });

  return { end, market, opening: primary.price };
});

export const holdings = Effect.fn("holdings")(function* (
  market: typeof ContractId.Type | null,
  account: typeof ContractId.Type,
  unsettled: TradeIntent | null,
) {
  const owner = Address.fromString(account).toScVal();

  const { cash, position } = yield* Effect.all(
    {
      cash: read(USDC_SAC, "balance", [owner], Dollars),
      position: market
        ? read(market, "position", [owner], Position)
        : Effect.succeed({ yes: 0n, no: 0n }),
    },
    { concurrency: "unbounded" },
  );

  const available = (
    held: bigint,
    isSpentBy: (trade: TradeIntent) => boolean,
  ) => {
    if (!unsettled || !isSpentBy(unsettled)) return held;

    return held > unsettled.amount ? held - unsettled.amount : 0n;
  };

  const sells = (outcome: TradeIntent["outcome"]) => (trade: TradeIntent) =>
    trade.action === "sell" &&
    trade.market === market &&
    trade.outcome === outcome;

  return {
    cash: available(cash, ({ action }) => action === "buy"),
    Yes: available(position.yes, sells("Yes")),
    No: available(position.no, sells("No")),
  };
});

export const marketResult = Effect.fn("marketResult")(function* (
  market: typeof ContractId.Type,
) {
  const { finality } = yield* read(market, "state", [], State);

  return finality.length === 1 ? null : finality[1][0];
});

export const payout = ({ yes, no }: typeof Position.Type, result: Resolution) =>
  ({ Yes: yes, No: no, Void: (yes + no) / 2n })[result];

const ownerEvents = Effect.fn("ownerEvents")(function* (
  name: "bought" | "redeemed",
  account: typeof ContractId.Type,
  startLedger: number,
  market?: typeof ContractId.Type,
) {
  const ledger = yield* Ledger;

  const events = yield* ledger.events(
    {
      topics: [
        nativeToScVal(name, { type: "symbol" }),
        Address.fromString(account).toScVal(),
      ],
      ...(market && { contract: market }),
    },
    startLedger,
  );

  return events.toReversed();
});

const scanStarts = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const { sequence } = yield* ledger.latest;

  return Array.from({ length: HISTORY_SCANS }, (_, scan) =>
    Math.max(1, sequence - (scan + 1) * LEDGERS_PER_SCAN + SCAN_MARGIN),
  );
});

const paidOut = Effect.fn("paidOut")(function* (
  market: typeof ContractId.Type,
  account: typeof ContractId.Type,
) {
  for (const start of yield* scanStarts) {
    const [event] = yield* ownerEvents("redeemed", account, start, market);

    if (event) {
      const { paid } = yield* decoded(event.value, Redeemed);

      return paid;
    }
  }

  return null;
});

const tradedRound = Effect.fn("tradedRound")(function* (
  market: typeof ContractId.Type,
  account: typeof ContractId.Type,
) {
  yield* verifyMarket(reader, market);

  const owner = Address.fromString(account).toScVal();
  const position = yield* read(market, "position", [owner], Position);
  const result = yield* marketResult(market);

  if (position.yes + position.no > 0n) {
    return {
      market,
      result,
      payout: result ? payout(position, result) : 0n,
      isPaid: false,
    };
  }

  const paid = result && (yield* paidOut(market, account));

  return paid === null ? null : { market, result, payout: paid, isPaid: true };
});

export type TradedRound = NonNullable<
  Effect.Success<ReturnType<typeof tradedRound>>
>;

export const lastTradedRound = Effect.fn("lastTradedRound")(function* (
  account: typeof ContractId.Type,
  open: typeof ContractId.Type | null,
) {
  for (const start of yield* scanStarts) {
    const bought = yield* ownerEvents("bought", account, start);

    for (const contract of new Set(bought.map((event) => event.contract))) {
      if (contract === open || !isContract(contract)) continue;

      const round = yield* tradedRound(contract, account).pipe(
        Effect.catchTag("TradeRejected", () => Effect.succeed(null)),
      );

      if (round) return round;
    }
  }

  return null;
});

export { reader };
