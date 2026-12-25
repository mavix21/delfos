import { LedgerUnavailable, TradeRejected } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { isRelyingPartyOrigin } from "@delfos/account/release";
import { holdings, reader } from "@delfos/account/round";
import {
  offerTrade,
  type TradeIntent,
  type TradeOrder,
} from "@delfos/account/trade";
import { QuoteBody, SponsorshipAnswer } from "@delfos/relayer/answer";
import {
  type Cause,
  Data,
  Effect,
  Exit,
  Match,
  Schedule,
  Schema,
} from "effect";

import type { Failure, Problem } from "./failures";
import { post } from "./passkey";
import type { Settled, SignedTrade } from "./settlement";

type Account = TradeOrder["market"];

export type Offer = {
  intent: TradeIntent;
  fee: bigint;
  confirm?: () => Promise<SignedTrade | Problem>;
};

export type AccountView = {
  account: Account;
  market: Account | null;
  balances: Effect.Success<ReturnType<typeof holdings>>;
  unsettled: TradeIntent | null;
  ledger: number | undefined;
};

class SponsorDeclined extends Data.TaggedError("SponsorDeclined")<{
  readonly reason: Failure;
}> {}

const { Owner, Quoted, Unsettled } = SponsorshipAnswer.guards;

const encodeQuote = Schema.encodeSync(Schema.fromJsonString(QuoteBody));

const lookUp = Effect.fn("lookUp")(function* (
  route: "owner" | "unsettled",
  account: Account,
) {
  const body = yield* Effect.tryPromise({
    try: (signal) =>
      fetch(`/api/sponsorship/${route}?account=${account}`, {
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
        signal,
      }).then((response) => response.text()),
    catch: () => new LedgerUnavailable({ request: route }),
  });

  return yield* Schema.decodeEffect(Schema.fromJsonString(SponsorshipAnswer))(
    body,
  );
});

const declined = (answer: SponsorshipAnswer) =>
  Match.value(answer).pipe(
    Match.tag("Refused", () => new TradeRejected({ reason: "refused" })),
    Match.tag("Busy", () => new SponsorDeclined({ reason: "unpriced" })),
    Match.tag("Rejected", () => new SponsorDeclined({ reason: "connection" })),
    Match.orElse(() => new SponsorDeclined({ reason: "paused" })),
  );

function problem(
  error: Effect.Error<ReturnType<typeof prepare>> | Cause.TimeoutError,
): Problem {
  return {
    error: Match.value(error).pipe(
      Match.tag("TimeoutError", (): Failure => "LedgerUnavailable"),
      Match.tags({
        TradeRejected: (failure): Failure => failure.reason,
        SponsorDeclined: (failure) => failure.reason,
      }),
      Match.orElse((failure) => failure._tag),
    ),
  };
}

export const reached = (sequence: number) =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;

    yield* ledger.latest.pipe(
      Effect.repeat({
        until: (latest) => latest.sequence >= sequence,
        schedule: Schedule.spaced("1 second"),
      }),
    );
  });

const view = Effect.fn("view")(function* (
  market: Account | null,
  account: Account,
  settled: Settled | undefined,
) {
  const answer = yield* lookUp("unsettled", account);

  if (!Unsettled(answer))
    return yield* new LedgerUnavailable({ request: "unsettled trade" });

  const ledger = settled?.ledger;

  if (ledger !== undefined) yield* reached(ledger);

  const unsettled =
    answer.trade && answer.trade.hash !== settled?.hash
      ? answer.trade.intent
      : null;

  const balances = yield* holdings(market, account, unsettled);

  return { account, market, balances, unsettled, ledger };
});

export function readAccount(
  market: Account | null,
  account: Account,
  settled: Settled | undefined,
): Promise<AccountView | Problem> {
  return view(market, account, settled).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("12 seconds"),
    Effect.match({ onFailure: problem, onSuccess: (read) => read }),
    Effect.runPromise,
  );
}

const connect = Effect.fn("connect")(function* (account: Account) {
  const owner = yield* lookUp("owner", account);

  if (!Owner(owner)) return yield* declined(owner);

  const { release, creation } = owner;
  const { origin } = window.location;

  if (window.top !== window || !isRelyingPartyOrigin(release, origin))
    return yield* new TradeRejected({ reason: "connection" });

  const { connectTrader } = yield* Effect.promise(
    () => import("@delfos/account/signing"),
  );

  return yield* connectTrader(release, { ...creation, account }, origin);
});

const openConnection = (account: Account) =>
  connect(account).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("30 seconds"),
    Effect.runPromiseExit,
  );

const connections = new Map<Account, ReturnType<typeof openConnection>>();

export function connectAhead(account: Account) {
  const known = connections.get(account);

  if (known) return known;

  const connection = openConnection(account);
  connections.set(account, connection);
  void connection.then((opened) => {
    if (Exit.isFailure(opened)) connections.delete(account);
  });

  return connection;
}

const quote = Effect.fn("quote")(function* (
  order: TradeOrder,
  account: Account,
) {
  const requestId = crypto.randomUUID();

  const answer = yield* Effect.tryPromise({
    try: () => post("quote", encodeQuote({ requestId, account, order })),
    catch: () => new LedgerUnavailable({ request: "quote" }),
  });

  return Quoted(answer) ? answer : yield* declined(answer);
});

const prepare = Effect.fn("prepare")(function* (
  order: TradeOrder,
  end: bigint,
  account: Account | null,
) {
  if (!account) {
    const { intent, fee, cutoff } = yield* offerTrade(reader, order);

    if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });

    return { intent, fee };
  }

  const { trader, quoted } = yield* Effect.all(
    {
      trader: Effect.flatten(Effect.promise(() => connectAhead(account))),
      quoted: quote(order, account),
    },
    { concurrency: "unbounded" },
  );

  const { intent, fee, cutoff, confirm } = yield* trader.prepare(order, quoted);

  if (cutoff !== end) return yield* new TradeRejected({ reason: "market" });

  const runConfirm = Effect.runPromiseWith(yield* Effect.context<Ledger>());

  return {
    intent,
    fee,
    confirm: () =>
      confirm.pipe(
        Effect.match({
          onFailure: problem,
          onSuccess: ({ authorization }) => ({
            record: quoted.record,
            intent,
            authorization,
          }),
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
