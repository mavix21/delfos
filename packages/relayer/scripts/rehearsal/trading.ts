import { TradeRejected } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { currentRound, holdings } from "@delfos/account/round";
import { connectTrader, type Passkeys } from "@delfos/account/signing";
import { offerTrade, tradeArgs, TradeOrder } from "@delfos/account/trade";
import { Operation } from "@stellar/stellar-sdk";
import { Clock, Effect, Option, Ref, Schedule, Schema } from "effect";

import { QuoteBody, SponsorshipAnswer } from "../../src/answer.ts";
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

const isWaiting = SponsorshipAnswer.isAnyOf(["Pending"]);

type Market = TradeOrder["market"];

type Trader = Effect.Success<ReturnType<typeof openTrader>>;

export const openRound = Effect.fn("openRound")(function* (seconds: bigint) {
  const ledger = yield* Ledger;
  let unlisted = 0;

  while (unlisted < UNLISTED_CHECKS) {
    const { closeTime } = yield* ledger.latest;

    const round = yield* currentRound.pipe(
      Effect.catchTag("TradeRejected", () =>
        Effect.succeed({ end: closeTime, market: null }),
      ),
    );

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

    if (!Quoted(quoted)) return yield* unexpected("a price", quoted);

    const { confirm } = yield* prepare(order, quoted);

    return { confirm, record: quoted.record };
  });

  const sign = Effect.fn("sign")(function* (order: TradeOrder) {
    const { confirm, record } = yield* review(order).pipe(
      Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 5 }),
    );

    const { intent, authorization } = yield* confirm;

    return JSON.stringify({ record, intent, authorization });
  });

  const submit = (body: string) =>
    customer.browser.post("trade", body).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("2 seconds"),
        times: 20,
        while: isWaiting,
      }),
    );

  return { quote, sign, submit, account: customer.account };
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
  const promptsBefore = customer.assertions();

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
  const prompts = customer.assertions() - promptsBefore;

  yield* requireThat(
    "one owner approval per trade",
    prompts === 10,
    `${prompts} approvals for 10 trades`,
  );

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

  const quoted = yield* dismissed.quote(buy(market, "Yes", BEYOND_ANY_CASH));

  if (!Quoted(quoted)) {
    return yield* unexpected("a price for any trade size", quoted);
  }

  yield* passed("a cancelled approval sends nothing and no size is refused", {
    market,
  });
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

    const trades = yield* Effect.forEach(
      crowd,
      Effect.fn("tradeTogether")(function* (customer, index) {
        const trader = yield* openTrader(stage, customer);
        const answers = yield* Ref.make<ReadonlyArray<string>>([]);
        const order = buy(market, index % 2 === 0 ? "Yes" : "No", DOLLAR);

        yield* trader.sign(order).pipe(
          Effect.flatMap(trader.submit),
          Effect.tap(({ _tag }) =>
            Ref.update(answers, (earlier) => [...earlier, _tag]),
          ),
          Effect.repeat({ until: Settled, times: 10 }),
          Effect.filterOrFail(Settled, (answer) =>
            unexpected("a settled trade in a crowd", answer),
          ),
        );

        const now = yield* Clock.currentTimeMillis;

        return {
          answers: yield* Ref.get(answers),
          seconds: Math.round((now - startedAt) / 1_000),
        };
      }),
      { concurrency: "unbounded" },
    );

    yield* passed("customers trading together all settle", {
      market,
      answers: trades.map(({ answers }) => answers),
      secondsToReceipt: trades.map(({ seconds }) => seconds),
    });
  },
);
