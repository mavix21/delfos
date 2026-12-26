import {
  Address,
  FeeBumpTransaction,
  nativeToScVal,
  Networks,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Fiber, Option, Schema } from "effect";

import eventPlan from "../../../contracts/event-plan.json" with { type: "json" };
import { TradeRejected } from "./errors.ts";
import { Ledger } from "./ledger.ts";
import { type AccountRelease, ContractId } from "./release.ts";

export { eventPlan };

export const BTC_FACTORY =
  "CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW";

const MARKET_WASM_HASH =
  "3b4b313993f0fb385fb3a1ed611f2dbcf5033b56499b1bb81fefd5f1e9347e10";

export const USDC_SAC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const SIGNATURE_LEDGERS = { buy: 60, sell: 12 };

const BUY_SIGNING_SECONDS = 120n;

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

const listedMarket = Effect.fn("listedMarket")(function* (
  release: Pick<AccountRelease, "sponsor">,
  market: TradeOrder["market"],
  factory: string,
) {
  const ledger = yield* Ledger;

  const { listed, running, config } = yield* Effect.all(
    {
      listed: ledger.read(release.sponsor, factory, "is_market", [
        Address.fromString(market).toScVal(),
      ]),
      running: ledger.sharedCodeHash(market, factory),
      config: ledger.read(release.sponsor, market, "config", []),
    },
    { concurrency: "unbounded" },
  );

  if (
    !Option.exists(listed, (answer) => scValToNative(answer) === true) ||
    !Option.contains(running, MARKET_WASM_HASH) ||
    Option.isNone(config)
  ) {
    return yield* new TradeRejected({ reason: "market" });
  }

  return config.value;
});

export const verifyRound = Effect.fn("verifyRound")(function* (
  release: Pick<AccountRelease, "sponsor">,
  market: TradeOrder["market"],
) {
  const config = yield* listedMarket(release, market, BTC_FACTORY);

  const { cutoff } = yield* Schema.decodeUnknownEffect(MarketConfig)(
    scValToNative(config),
  ).pipe(Effect.mapError(() => new TradeRejected({ reason: "market" })));

  return cutoff;
});

const EventConfig = Schema.Struct({
  ...MarketConfig.fields,
  resolver: Schema.Literal(eventPlan.resolver),
});

export const verifyFootball = Effect.fn("verifyFootball")(function* (
  release: Pick<AccountRelease, "sponsor">,
  market: TradeOrder["market"],
) {
  const ledger = yield* Ledger;

  const { factory, resolver } = yield* Effect.all(
    {
      factory: ledger.executableHash(eventPlan.factory),
      resolver: ledger.executableHash(eventPlan.resolver),
    },
    { concurrency: 2 },
  );

  if (
    !Option.contains(factory, eventPlan.factoryHash) ||
    !Option.contains(resolver, eventPlan.resolverHash)
  )
    return yield* new TradeRejected({ reason: "market" });
  const config = yield* listedMarket(release, market, eventPlan.factory);

  const { cutoff } = yield* Schema.decodeUnknownEffect(EventConfig)(
    scValToNative(config),
  ).pipe(Effect.mapError(() => new TradeRejected({ reason: "market" })));

  return cutoff;
});

export const verifyMarket = (
  release: Pick<AccountRelease, "sponsor">,
  market: TradeOrder["market"],
) =>
  verifyRound(release, market).pipe(
    Effect.catchTag("TradeRejected", () => verifyFootball(release, market)),
  );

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
  const quoting = yield* Effect.forkScoped(quoteTrade(release, order));
  const cutoff = yield* verifyMarket(release, order.market);
  const { intent, fee } = yield* Fiber.join(quoting);

  if (intent.expiresAt > cutoff) {
    return yield* new TradeRejected({ reason: "quote" });
  }

  if (order.action === "sell") return { intent, fee, cutoff };

  const deadline = intent.expiresAt + BUY_SIGNING_SECONDS;
  const expiresAt = deadline < cutoff ? deadline : cutoff;

  return { intent: { ...intent, expiresAt }, fee, cutoff };
}, Effect.scoped);

export function tradeArgs(owner: string, intent: TradeIntent) {
  return [
    Address.fromString(owner).toScVal(),
    outcomeArg(intent.outcome),
    i128(intent.amount),
    i128(intent.minOut),
    nativeToScVal(intent.expiresAt, { type: "u64" }),
  ];
}

const isSameTrade = Schema.toEquivalence(TradeIntent);

export interface SignedTerms {
  readonly intent: TradeIntent;
  readonly authorization: string;
}

export interface LandedTrade {
  readonly ledger: number;
  readonly output: bigint | null;
}

export const landedTrade = Effect.fn("landedTrade")(function* (
  hash: string,
  signed: SignedTerms,
) {
  const ledger = yield* Ledger;
  const { found } = yield* ledger.rpcTransaction(hash);

  if (Option.isNone(found) || !carries(found.value.envelope, signed)) {
    return Option.none<LandedTrade>();
  }

  const { successful, returned, ledger: sequence } = found.value;
  const output = successful ? outputIn(returned) : Option.some(null);

  return Option.map(output, (received): LandedTrade => ({
    ledger: sequence,
    output: received,
  }));
});

const outputIn = (returned: xdr.ScVal | undefined) =>
  Option.fromUndefinedOr(returned).pipe(
    Option.map((value) => scValToNative(value)),
    Option.flatMap(
      Schema.decodeUnknownOption(Schema.BigInt.check(UNITS_RANGE)),
    ),
  );

function carries(envelope: string, { intent, authorization }: SignedTerms) {
  const [entry, ...others] = Option.match(invocationIn(envelope), {
    onNone: () => [],
    onSome: ({ auth }) => auth,
  });

  return (
    others.length === 0 &&
    entry?.toXdr("base64") === authorization &&
    Option.exists(tradeIn(envelope), (trade) => isSameTrade(trade, intent))
  );
}

function invocationIn(envelope: string) {
  const transaction = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);

  if (transaction instanceof FeeBumpTransaction) return Option.none();

  const [operation] = transaction.operations;

  if (
    operation?.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeInvokeContract"
  ) {
    return Option.none();
  }

  return Option.some({
    call: operation.func.invokeContract,
    auth: operation.auth ?? [],
  });
}

export function tradeIn(envelope: string) {
  return Option.flatMap(invocationIn(envelope), ({ call }) => {
    const [, outcome, ...amounts] = call.args.map((arg) => scValToNative(arg));
    const [amount, minOut, expiresAt] = amounts.map(String);

    return Schema.decodeUnknownOption(TradeIntent)({
      market: Address.fromScAddress(call.contractAddress).toString(),
      action: String(call.functionName),
      outcome: String(outcome),
      amount,
      minOut,
      expiresAt,
    });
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
