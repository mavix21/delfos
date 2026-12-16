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
import { Effect, Schema, Match, type Cause } from "effect";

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
  | "closed"
  | "cash"
  | "holding";

export type Offer = {
  intent: TradeIntent;
  fee: bigint;
  confirm?: () => Promise<Failure | null>;
};

export type Session = {
  owner: Owner;
  balances: Effect.Success<ReturnType<typeof holdings>>;
};

type Problem = { error: Failure };

const verify = Effect.fn("verify")(function* (
  market: TradeOrder["market"],
  data: string,
) {
  const { CreationEvidence } = yield* Effect.promise(
    () => import("@delfos/account/creation"),
  );

  const session = Schema.Struct({
    release: AccountRelease,
    evidence: CreationEvidence,
  });

  const owner = yield* Schema.decodeEffect(Schema.fromJsonString(session))(
    data,
  );

  if (
    window.top !== window ||
    window.location.origin !== `https://${owner.release.relyingPartyId}`
  ) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  const balances = yield* holdings(market, owner.evidence.account);

  return { owner, balances };
});

function problem(
  error: Effect.Error<ReturnType<typeof prepare>> | Cause.TimeoutError,
): Problem {
  return {
    error: Match.value(error).pipe(
      Match.tag("TimeoutError", (): Failure => "LedgerUnavailable"),
      Match.tag("TradeRejected", (failure) => failure.reason),
      Match.orElse((failure) => failure._tag),
    ),
  };
}

export function verifySession(market: TradeOrder["market"], data: string) {
  return verify(market, data).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("12 seconds"),
    Effect.match({ onFailure: problem, onSuccess: (session) => session }),
    Effect.runPromise,
  );
}

const prepare = Effect.fn("prepare")(function* (
  order: TradeOrder,
  end: bigint,
  owner?: Owner,
) {
  if (!owner) {
    const cutoff = yield* verifyMarket(reader, order.market);

    if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });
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
  const { intent, fee, cutoff, confirm } = yield* trader.prepare(submitted);

  if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });

  const runConfirm = Effect.runPromiseWith(yield* Effect.context<Ledger>());

  return {
    intent,
    fee,
    confirm: () =>
      confirm.pipe(
        Effect.match({
          onFailure: (error) =>
            error instanceof TradeRejected ? error.reason : error._tag,
          onSuccess: () => null,
        }),
        runConfirm,
      ),
  };
});

export function requestOffer(
  order: TradeOrder,
  end: bigint,
  owner?: Owner,
): Promise<Offer | Problem> {
  return prepare(order, end, owner).pipe(
    Effect.catchTag("TradeRejected", (failure) =>
      Effect.gen(function* () {
        if (failure.reason !== "refused") return yield* failure;

        const ledger = yield* Ledger;
        const { closeTime } = yield* ledger.latest;

        return {
          error: closeTime >= end ? "closed" : "refused",
        } satisfies Problem;
      }),
    ),
    Effect.provide(Ledger.testnet),
    Effect.timeout("30 seconds"),
    Effect.match({
      onFailure: problem,
      onSuccess: (offer) => offer,
    }),
    Effect.runPromise,
  );
}
