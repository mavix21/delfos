import {
  Address,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { TradeRejected } from "./errors.ts";
import { Ledger } from "./ledger.ts";
import { AccountRelease, ContractId } from "./release.ts";

const MARKET_WASM_HASH =
  "3b4b313993f0fb385fb3a1ed611f2dbcf5033b56499b1bb81fefd5f1e9347e10";

const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const MAX_I128 = (1n << 127n) - 1n;

export const TradeRelease = Schema.Struct({
  ...AccountRelease.fields,
  factory: ContractId,
});

export type TradeRelease = typeof TradeRelease.Type;

const Units = Schema.BigIntFromString.check(
  Schema.isBetweenBigInt({ minimum: 1n, maximum: MAX_I128 }),
);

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
  expiresAt: Units,
});

export type TradeIntent = typeof TradeIntent.Type;

const Quote = Schema.Struct({
  output: Schema.BigInt,
  fee: Schema.BigInt,
  expires_at: Schema.BigInt,
});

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
  release: TradeRelease,
  market: TradeOrder["market"],
) {
  const ledger = yield* Ledger;

  const listed = yield* ledger.read(
    release.sponsor,
    release.factory,
    "is_market",
    [Address.fromString(market).toScVal()],
  );

  const running = yield* ledger.executableHash(market);

  if (
    !Option.exists(listed, (answer) => scValToNative(answer) === true) ||
    !Option.contains(running, MARKET_WASM_HASH)
  ) {
    return yield* new TradeRejected({ reason: "market" });
  }
});

export const quoteTrade = Effect.fn("quoteTrade")(function* (
  release: TradeRelease,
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
  );

  return {
    fee: quote.fee,
    intent: TradeIntent.make({
      ...order,
      minOut: quote.output,
      expiresAt: quote.expires_at,
    }),
  };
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

function invocation(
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
