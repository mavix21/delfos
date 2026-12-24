import {
  Address,
  FeeBumpTransaction,
  nativeToScVal,
  Networks,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { TradeRejected } from "./errors.ts";
import { Ledger } from "./ledger.ts";
import { type AccountRelease, ContractId } from "./release.ts";

export const BTC_FACTORY =
  "CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW";

const MARKET_WASM_HASH =
  "3b4b313993f0fb385fb3a1ed611f2dbcf5033b56499b1bb81fefd5f1e9347e10";

export const USDC_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const SIGNATURE_LEDGERS = 12;

const UNITS_RANGE = Schema.isBetweenBigInt({
  minimum: 1n,
  maximum: (1n << 127n) - 1n,
});

const SECONDS_RANGE = Schema.isBetweenBigInt({
  minimum: 1n,
  maximum: (1n << 64n) - 1n,
});

const Units = Schema.BigIntFromString.check(UNITS_RANGE);

export const TradeOrder = Schema.Struct({
  market: ContractId,
  action: Schema.Literals(["buy", "sell"]),
  outcome: Schema.Literals(["Yes", "No"]),
  amount: Units,
});

export type TradeOrder = typeof TradeOrder.Type;

export const TradeIntent = Schema.Struct({
  ...TradeOrder.fields,
  minOut: Units,
  expiresAt: Schema.BigIntFromString.check(SECONDS_RANGE),
});

export type TradeIntent = typeof TradeIntent.Type;

const Quote = Schema.Struct({
  output: Schema.BigInt.check(UNITS_RANGE),
  fee: Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n)),
  expires_at: Schema.BigInt.check(SECONDS_RANGE),
});

const MarketConfig = Schema.Struct({ cutoff: Schema.BigInt });

const QUOTES = {
  buy: {
    method: "quote_buy",
    schema: Quote.pipe(Schema.encodeKeys({ output: "shares_out" })),
  },
  sell: {
    method: "quote_sell",
    schema: Quote.pipe(Schema.encodeKeys({ output: "usdc_out" })),
  },
};

export const verifyMarket = Effect.fn("verifyMarket")(function* (
  release: Pick<AccountRelease, "sponsor">,
  market: TradeOrder["market"],
) {
  const ledger = yield* Ledger;

  const listed = yield* ledger.read(release.sponsor, BTC_FACTORY, "is_market", [
    Address.fromString(market).toScVal(),
  ]);

  const running = yield* ledger.executableHash(market);

  if (
    !Option.exists(listed, (answer) => scValToNative(answer) === true) ||
    !Option.contains(running, MARKET_WASM_HASH)
  ) {
    return yield* new TradeRejected({ reason: "market" });
  }

  const config = yield* ledger.read(release.sponsor, market, "config", []);

  if (Option.isNone(config)) {
    return yield* new TradeRejected({ reason: "market" });
  }

  const { cutoff } = yield* Schema.decodeUnknownEffect(MarketConfig)(
    scValToNative(config.value),
  ).pipe(Effect.mapError(() => new TradeRejected({ reason: "market" })));

  return cutoff;
});

export const quoteTrade = Effect.fn("quoteTrade")(function* (
  release: Pick<AccountRelease, "sponsor">,
  order: TradeOrder,
) {
  const ledger = yield* Ledger;
  const { method, schema } = QUOTES[order.action];

  const answer = yield* ledger.read(release.sponsor, order.market, method, [
    outcomeArg(order.outcome),
    i128(order.amount),
  ]);

  if (Option.isNone(answer)) {
    return yield* new TradeRejected({ reason: "refused" });
  }

  const quote = yield* Schema.decodeUnknownEffect(schema)(
    scValToNative(answer.value),
  ).pipe(Effect.mapError(() => new TradeRejected({ reason: "quote" })));

  return {
    fee: quote.fee,
    intent: TradeIntent.make({
      ...order,
      minOut: quote.output,
      expiresAt: quote.expires_at,
    }),
  };
});

export const offerTrade = Effect.fn("offerTrade")(function* (
  release: Pick<AccountRelease, "sponsor">,
  order: TradeOrder,
) {
  const cutoff = yield* verifyMarket(release, order.market);
  const { intent, fee } = yield* quoteTrade(release, order);

  if (intent.expiresAt > cutoff) {
    return yield* new TradeRejected({ reason: "quote" });
  }

  return { intent, fee, cutoff };
});

export function tradeArgs(owner: string, intent: TradeIntent) {
  return [
    Address.fromString(owner).toScVal(),
    outcomeArg(intent.outcome),
    i128(intent.amount),
    i128(intent.minOut),
    nativeToScVal(intent.expiresAt, { type: "u64" }),
  ];
}

export const isSameTrade = Schema.toEquivalence(TradeIntent);

export const landedTrade = Effect.fn("landedTrade")(function* (
  hash: string,
  intent: TradeIntent,
) {
  const ledger = yield* Ledger;
  const { found } = yield* ledger.rpcTransaction(hash);

  return Option.filter(found, ({ envelope }) =>
    Option.exists(tradeIn(envelope), (trade) => isSameTrade(trade, intent)),
  );
});

export function tradeIn(envelope: string) {
  const transaction = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);

  if (transaction instanceof FeeBumpTransaction) return Option.none();

  const [operation] = transaction.operations;

  if (
    operation?.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeInvokeContract"
  ) {
    return Option.none();
  }

  const { contractAddress, functionName, args } = operation.func.invokeContract;

  const [, outcome, ...amounts] = args.map((arg) => scValToNative(arg));
  const [amount, minOut, expiresAt] = amounts.map(String);

  return Schema.decodeUnknownOption(TradeIntent)({
    market: Address.fromScAddress(contractAddress).toString(),
    action: String(functionName),
    outcome: String(outcome),
    amount,
    minOut,
    expiresAt,
  });
}

export function tradeAuthorization(owner: string, intent: TradeIntent) {
  const payments =
    intent.action === "buy"
      ? [
          invocation(USDC_SAC, "transfer", [
            Address.fromString(owner).toScVal(),
            Address.fromString(intent.market).toScVal(),
            i128(intent.amount),
          ]),
        ]
      : [];

  return invocation(
    intent.market,
    intent.action,
    tradeArgs(owner, intent),
    payments,
  );
}

export function contextRuleIds(action: TradeOrder["action"]) {
  return action === "buy" ? [0, 0] : [0];
}

export function isUnsignedOwnerTrade(
  recorded: ReadonlyArray<xdr.SorobanAuthorizationEntry>,
  owner: string,
  intent: TradeIntent,
) {
  const [entry, ...others] = recorded;

  return (
    others.length === 0 &&
    entry?.credentials.type === "sorobanCredentialsAddressV2" &&
    entry.credentials.addressV2.signature.type === "scvVoid" &&
    isOwnerTrade(entry, owner, intent)
  );
}

export function isOwnerTrade(
  entry: xdr.SorobanAuthorizationEntry,
  owner: string,
  intent: TradeIntent,
) {
  return (
    entry.credentials.type === "sorobanCredentialsAddressV2" &&
    Address.fromScAddress(entry.credentials.addressV2.address).toString() ===
      owner &&
    entry.rootInvocation.toXdr("base64") ===
      tradeAuthorization(owner, intent).toXdr("base64")
  );
}

export function invocation(
  contract: string,
  method: string,
  args: Array<xdr.ScVal>,
  calls: Array<xdr.SorobanAuthorizedInvocation> = [],
) {
  return new xdr.SorobanAuthorizedInvocation({
    function:
      xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contract).toScAddress(),
          functionName: method,
          args,
        }),
      ),
    subInvocations: calls,
  });
}

function outcomeArg(outcome: TradeOrder["outcome"]) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(outcome)]);
}

function i128(value: bigint) {
  return nativeToScVal(value, { type: "i128" });
}
