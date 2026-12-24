import type { CreationEvidence } from "@delfos/account/creation";
import {
  LedgerUnavailable,
  TradeRejected,
  type TradeFault,
} from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { AccountRelease, isRelyingPartyOrigin } from "@delfos/account/release";
import { holdings, reader } from "@delfos/account/round";
import {
  offerTrade,
  TradeOrder,
  type TradeIntent,
} from "@delfos/account/trade";
import { SponsorshipAnswer } from "@delfos/relayer/answer";
import { Effect, Schema, Match, type Cause } from "effect";

type Account = CreationEvidence["account"];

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

export type AccountView = {
  account: Account;
  market: Account | null;
  balances: Effect.Success<ReturnType<typeof holdings>>;
  unsettled: TradeIntent | null;
};

type Problem = { error: Failure };

const request = (path: string) =>
  Effect.tryPromise({
    try: (signal) =>
      fetch(path, {
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal,
      }).then(async (response) => ({
        status: response.status,
        body: await response.text(),
      })),
    catch: () => new LedgerUnavailable({ request: path }),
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

const view = Effect.fn("view")(function* (
  market: Account | null,
  account: Account,
) {
  const { body } = yield* request(
    "/api/sponsorship/unsettled?account=" + account,
  );

  const answer = yield* Schema.decodeEffect(
    Schema.fromJsonString(SponsorshipAnswer),
  )(body);

  if (!SponsorshipAnswer.guards.Unsettled(answer))
    return yield* new LedgerUnavailable({ request: "unsettled trade" });

  const balances = yield* holdings(market, account, answer.trade);

  return { account, market, balances, unsettled: answer.trade };
});

export function readAccount(
  market: Account | null,
  account: Account,
): Promise<AccountView | Problem> {
  return view(market, account).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("12 seconds"),
    Effect.match({ onFailure: problem, onSuccess: (read) => read }),
    Effect.runPromise,
  );
}

const ownerOf = Effect.fn("ownerOf")(function* (account: Account) {
  const { status, body } = yield* request("/api/trader");

  if (status === 204) return null;

  const { CreationEvidence } = yield* Effect.promise(
    () => import("@delfos/account/creation"),
  );

  const owner = yield* Schema.decodeEffect(
    Schema.fromJsonString(
      Schema.Struct({ release: AccountRelease, evidence: CreationEvidence }),
    ),
  )(body);

  if (
    window.top !== window ||
    owner.evidence.account !== account ||
    !isRelyingPartyOrigin(owner.release, window.location.origin)
  ) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  return owner;
});

const prepare = Effect.fn("prepare")(function* (
  order: TradeOrder,
  end: bigint,
  account: Account | null,
) {
  const owner = account && (yield* ownerOf(account));

  if (!owner) {
    const { intent, fee, cutoff } = yield* offerTrade(reader, order);

    if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });

    return { intent, fee };
  }

  const { connectTrader } = yield* Effect.promise(
    () => import("@delfos/account/signing"),
  );

  const trader = yield* connectTrader(
    owner.release,
    owner.evidence,
    window.location.origin,
  );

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
  account: Account | null,
): Promise<Offer | Problem> {
  return prepare(order, end, account).pipe(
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
