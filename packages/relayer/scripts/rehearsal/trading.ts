import { TradeRejected } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { currentRound, holdings } from "@delfos/account/round";
import { connectTrader, type Passkeys } from "@delfos/account/signing";
import { offerTrade, tradeArgs, TradeOrder } from "@delfos/account/trade";
import { Operation } from "@stellar/stellar-sdk";
import { Clock, Effect, Option, Ref, Schedule, Schema } from "effect";

import { QuoteBody, SponsorshipAnswer } from "../../src/answer.ts";
import { watchCapacity } from "./capacity.ts";
import { type Customer, unexpected } from "./customer.ts";
import { submitAs } from "./direct.ts";
import { sentEnvelopes } from "./journal.ts";
import { passed, RehearsalFailed, requireThat } from "./report.ts";
import { ORIGIN, type Stage } from "./stage.ts";

const DOLLAR = 10_000_000n;

const RIVAL_BUY = 5n * DOLLAR;

const BEYOND_ANY_CASH = 10_000n * DOLLAR;

const UNLISTED_CHECKS = 12;

export const TRADING_SECONDS = 210n;

export const CROWD_SECONDS = 90n;

const CANCELLED = "a cancelled approval sends nothing";

const quoteBody = Schema.encodeSync(Schema.fromJsonString(QuoteBody));

const { Failed, Quoted, Settled } = SponsorshipAnswer.guards;

const isUnresolved = SponsorshipAnswer.isAnyOf(["Pending", "Busy"]);

const isUnquoted = SponsorshipAnswer.isAnyOf(["Busy", "Refused"]);

const wasNeverSent = SponsorshipAnswer.isAnyOf(["Expired", "Refused"]);

const isStale = Schema.is(Schema.Literals(["quote", "refused"]));

class QuoteLost extends Schema.TaggedError<QuoteLost>()("QuoteLost", {
  reason: Schema.String,
}) {
  override get message() {
    return `No price held long enough to sign: ${this.reason}`;
  }
}

type Market = TradeOrder["market"];

type Trader = Effect.Success<ReturnType<typeof openTrader>>;

export const openRound = Effect.fn("openRound")(function* (seconds: bigint) {
  const ledger = yield* Ledger;
  let unlisted = 0;

  while (unlisted < UNLISTED_CHECKS) {
    const { closeTime } = yield* ledger.latest;
    const round = yield* currentRound;

    if (round.market && round.end - closeTime >= seconds) {
      return Option.some(round.market);
    }

    unlisted = round.market ? 0 : unlisted + 1;
    yield* Effect.sleep("5 seconds");
  }

  return Option.none<Market>();
});

const openTrader = Effect.fn("openTrader")(function* (
  { release }: Stage,
  customer: Customer,
  passkeys: Passkeys = customer.passkeys,
) {
  const creation = yield* customer.creation;

  const { prepare } = yield* connectTrader(
    release,
    { ...creation, account: customer.account },
    ORIGIN,
    passkeys,
  );

  const answers = yield* Ref.make<ReadonlyArray<string>>([]);

  const quote = (order: TradeOrder) =>
    customer.browser.post(
      "quote",
      quoteBody({
        requestId: crypto.randomUUID(),
        account: customer.account,
        order,
      }),
    );

  const review = Effect.fn("review")(function* (order: TradeOrder) {
    const quoted = yield* quote(order);

    if (isUnquoted(quoted)) {
      return yield* new QuoteLost({ reason: quoted._tag });
    }

    if (!Quoted(quoted)) return yield* unexpected("a price", quoted);

    const { confirm } = yield* prepare(order, quoted).pipe(
      Effect.catchTag("TradeRejected", (rejected) =>
        Effect.fail(
          isStale(rejected.reason)
            ? new QuoteLost({ reason: rejected.reason })
            : rejected,
        ),
      ),
    );

    return { confirm, record: quoted.record };
  });

  const sign = Effect.fn("sign")(function* (order: TradeOrder) {
    const promptsBefore = customer.assertions();

    const { confirm, record } = yield* review(order).pipe(
      Effect.retry({
        schedule: Schedule.spaced("2 seconds"),
        times: 5,
        while: ({ _tag }) => _tag === "QuoteLost",
      }),
    );

    const { intent, authorization } = yield* confirm;
    const prompts = customer.assertions() - promptsBefore;

    yield* requireThat(
      "one owner approval per trade",
      prompts === 1,
      `${prompts} approvals`,
    );

    return JSON.stringify({ record, intent, authorization });
  });

  const submit = (body: string) =>
    customer.browser.post("trade", body).pipe(
      Effect.tap(({ _tag }) =>
        Ref.update(answers, (earlier) => [...earlier, _tag]),
      ),
      Effect.repeat({
        schedule: Schedule.spaced("2 seconds"),
        times: 45,
        while: isUnresolved,
      }),
    );

  return { quote, sign, submit, answers: Ref.get(answers) };
});

const settle = Effect.fn("settle")(function* (
  trader: Trader,
  order: TradeOrder,
) {
  const body = yield* trader.sign(order);
  const answer = yield* trader.submit(body);

  if (!Settled(answer)) return yield* unexpected("a settled trade", answer);

  return { body, hash: answer.hash };
});

const buy = (market: Market, outcome: TradeOrder["outcome"], amount: bigint) =>
  TradeOrder.make({ market, action: "buy", outcome, amount });

export const rehearseTrades = Effect.fn("rehearseTrades")(function* (
  stage: Stage,
  customer: Customer,
  market: Market,
) {
  const trader = yield* openTrader(stage, customer);

  const cashOut = Effect.fn("cashOut")(function* (
    outcome: TradeOrder["outcome"],
  ) {
    const held = yield* holdings(market, customer.account, null);

    return yield* settle(
      trader,
      TradeOrder.make({
        market,
        action: "sell",
        outcome,
        amount: held[outcome],
      }),
    );
  });

  yield* rehearseCancellation(stage, customer, market);

  const first = yield* settle(trader, buy(market, "Yes", DOLLAR));

  yield* rehearseReplay(stage, trader, first);

  yield* settle(trader, buy(market, "Yes", DOLLAR));
  yield* cashOut("Yes");

  for (const outcome of ["No", "Yes", "No"] as const) {
    yield* settle(trader, buy(market, outcome, DOLLAR));
    yield* cashOut(outcome);
  }

  const { cash } = yield* holdings(market, customer.account, null);
  const last = yield* settle(trader, buy(market, "Yes", cash));

  yield* passed("ten trades settle with one owner approval each", {
    market,
    first: first.hash,
    allCash: last.hash,
    allCashUnits: String(cash),
  });
});

const rehearseCancellation = Effect.fn("rehearseCancellation")(function* (
  stage: Stage,
  customer: Customer,
  market: Market,
) {
  const dismissed = yield* openTrader(
    stage,
    customer,
    customer.device.passkeys(() => {
      throw new DOMException("dismissed", "NotAllowedError");
    }),
  );

  const before = yield* sentEnvelopes(stage);

  const refusal = yield* dismissed.sign(buy(market, "Yes", DOLLAR)).pipe(
    Effect.flip,
    Effect.mapError(
      () => new RehearsalFailed({ check: CANCELLED, found: "a signature" }),
    ),
  );

  const after = yield* sentEnvelopes(stage);

  yield* requireThat(
    CANCELLED,
    refusal instanceof TradeRejected &&
      refusal.reason === "cancelled" &&
      after.length === before.length,
    refusal.message,
  );

  yield* passed(CANCELLED, { market });

  const quoted = yield* dismissed.quote(buy(market, "Yes", BEYOND_ANY_CASH));

  if (!Quoted(quoted)) return yield* unexpected("a $10,000 price", quoted);

  yield* passed("a $10,000 buy gets a price", { market });
});

const rehearseReplay = Effect.fn("rehearseReplay")(function* (
  stage: Stage,
  trader: Trader,
  { body, hash }: Effect.Success<ReturnType<typeof settle>>,
) {
  const before = yield* sentEnvelopes(stage);
  const answer = yield* trader.submit(body);
  const after = yield* sentEnvelopes(stage);

  if (!Settled(answer)) return yield* unexpected("the same receipt", answer);

  yield* requireThat(
    "a replayed trade is not sent again",
    answer.hash === hash && after.length === before.length,
    answer.hash,
  );

  yield* passed("a replayed trade returns its first receipt", { hash });
});

export const rehearseFailedTrade = Effect.fn("rehearseFailedTrade")(function* (
  stage: Stage,
  customer: Customer,
  market: Market,
) {
  const trader = yield* openTrader(stage, customer);
  const body = yield* trader.sign(buy(market, "Yes", DOLLAR));

  yield* stage.beforeNextSend(
    rivalBuy(stage, market).pipe(
      Effect.provide(Ledger.testnet),
      Effect.scoped,
      Effect.orDie,
    ),
  );

  const answer = yield* trader.submit(body);

  if (!Failed(answer)) return yield* unexpected("a failed trade", answer);

  yield* passed("a trade the Market refuses fails on the ledger", {
    hash: answer.hash,
  });
});

const rivalBuy = Effect.fn("rivalBuy")(function* (
  { release, treasury }: Stage,
  market: Market,
) {
  const { intent } = yield* offerTrade(release, buy(market, "Yes", RIVAL_BUY));

  yield* submitAs(
    treasury,
    Operation.invokeContractFunction({
      contract: market,
      function: "buy",
      args: tradeArgs(treasury.publicKey(), intent),
    }),
  );
});

export const rehearseTradingCrowd = Effect.fn("rehearseTradingCrowd")(
  function* (stage: Stage, crowd: ReadonlyArray<Customer>, market: Market) {
    const startedAt = yield* Clock.currentTimeMillis;

    const { result: trades, peak } = yield* watchCapacity(
      stage,
      crowd.length,
      Effect.forEach(
        crowd,
        Effect.fn("tradeTogether")(function* (customer, index) {
          const trader = yield* openTrader(stage, customer);
          const { cash } = yield* holdings(market, customer.account, null);
          const order = buy(market, index % 2 === 0 ? "Yes" : "No", DOLLAR);

          const answer = yield* trader
            .sign(order)
            .pipe(
              Effect.flatMap(trader.submit),
              Effect.repeat({ while: wasNeverSent, times: 10 }),
            );

          if (!Settled(answer)) {
            return yield* unexpected("a settled trade in a crowd", answer);
          }

          const now = yield* Clock.currentTimeMillis;
          const left = yield* holdings(market, customer.account, null);

          yield* requireThat(
            "one order spends once",
            cash - left.cash === DOLLAR,
            `${cash - left.cash} units spent`,
          );

          return {
            answers: yield* trader.answers,
            seconds: Math.round((now - startedAt) / 1_000),
          };
        }),
        { concurrency: "unbounded" },
      ),
    );

    yield* passed("customers trading together each settle one order", {
      market,
      answers: trades.map(({ answers }) => answers),
      secondsToReceipt: trades.map(({ seconds }) => seconds),
      ...peak,
    });
  },
);
