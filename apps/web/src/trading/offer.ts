import type { CreationEvidence } from "@delfos/account/creation";
import { TradeRejected, type TradeFault } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { AccountRelease } from "@delfos/account/release";
import { holdings, reader } from "@delfos/account/round";
import {
  quoteTrade,
  TradeOrder,
  verifyMarket,
  type TradeIntent,
} from "@delfos/account/trade";
import { Effect, Schema, Match } from "effect";

type Owner = {
  release: AccountRelease;
  evidence: CreationEvidence;
};

export type Failure =
  | TradeFault
  | "LedgerUnavailable"
  | "ReleaseRejected"
  | "AccountRejected"
  | "CreationRejected"
  | "CreationNotFound"
  | "SchemaError"
  | "cash"
  | "holding";

export type Offer = {
  intent: TradeIntent;
  fee: bigint;
  confirm?: () => Promise<Failure | null>;
};

export async function verifySession(
  market: TradeOrder["market"],
  data: string,
) {
  const { CreationEvidence } = await import("@delfos/account/creation");

  const session = Schema.Struct({
    release: AccountRelease,
    evidence: CreationEvidence,
  });

  const owner = Schema.decodeUnknownSync(Schema.fromJsonString(session))(data);

  if (
    window.top !== window ||
    window.location.origin !== `https://${owner.release.relyingPartyId}`
  )
    throw new TradeRejected({ reason: "connection" });

  const balances = await holdings(market, owner.evidence.account).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("12 seconds"),
    Effect.runPromise,
  );

  return { owner, balances };
}

const prepare = Effect.fn("prepare")(function* (
  order: TradeOrder,
  end: bigint,
  owner?: Owner,
) {
  const cutoff = yield* verifyMarket(reader, order.market);

  if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });

  if (!owner) {
    const quote = yield* quoteTrade(reader, order);

    if (quote.intent.expiresAt > cutoff)
      return yield* new TradeRejected({ reason: "quote" });

    return quote;
  }

  const { connectTrader } = yield* Effect.promise(
    () => import("@delfos/account/signing"),
  );

  const trader = yield* connectTrader(owner.release, owner.evidence);
  const submitted = yield* Schema.encodeEffect(TradeOrder)(order);
  const { intent, fee, confirm } = yield* trader.prepare(submitted);

  return {
    intent,
    fee,
    confirm: () =>
      confirm.pipe(
        Effect.provide(Ledger.testnet),
        Effect.match({
          onFailure: (error) =>
            error instanceof TradeRejected ? error.reason : error._tag,
          onSuccess: () => null,
        }),
        Effect.runPromise,
      ),
  };
});

export function requestOffer(
  order: TradeOrder,
  end: bigint,
  owner?: Owner,
): Promise<Offer | { error: Failure }> {
  return prepare(order, end, owner).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("30 seconds"),
    Effect.match({
      onFailure: (error) => ({
        error: Match.value(error).pipe(
          Match.tag("TimeoutError", (): Failure => "LedgerUnavailable"),
          Match.tag("TradeRejected", (failure) => failure.reason),
          Match.orElse((failure) => failure._tag),
        ),
      }),
      onSuccess: (offer) => offer,
    }),
    Effect.runPromise,
  );
}
