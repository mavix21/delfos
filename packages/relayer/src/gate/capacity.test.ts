import { derived, footprint, ready } from "@delfos/account/test/submissions";
import { market } from "@delfos/account/test/trades";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { SponsorshipAnswer } from "../answer.ts";
import { NotAdmitted } from "../errors.ts";
import { gateWorld, REGISTRATION } from "../test/gate-world.ts";
import { logsDuring } from "../test/world.ts";

const world = gateWorld();

const { Busy, Expired, Pending, Refused, Unavailable } =
  SponsorshipAnswer.cases;

const BUSY = Busy.make({ retryAfterSeconds: 5 });

const distinctSent = () => new Set(world.chain.sent).size;

const stalls = [
  {
    table: "sponsor_queue" as const,
    limits: [45],
    answer: Pending.make({}),
  },
  {
    table: "payer_claim" as const,
    limits: [5, 5],
    answer: Unavailable.make({}),
  },
];

const archived = () => ({
  ...ready(),
  restorePreamble: {
    transactionData: footprint(0, "2"),
    minResourceFee: "5000",
  },
});

const simulations = [
  {
    name: "unavailable when restoring the Market would cost too much",
    simulated: archived,
    answer: Unavailable.make({}),
  },
  {
    name: "refused when the Market would not take the trade",
    simulated: () => ({ error: "HostError" }),
    answer: Refused.make({}),
  },
];

describe("sharing the sponsor between traders", () => {
  it.effect("queues a burst in order and turns the rest away unsigned", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();

      const sent = yield* trader.signed(1n);

      const queued = yield* Effect.forEach([2n, 3n, 4n, 5n], (nonce) =>
        trader.signed(nonce),
      );

      const latecomer = yield* trader.signed(6n);

      yield* TestClock.setTime((Number(sent.intent.expiresAt) - 2) * 1_000);
      yield* trader.submit(sent);

      const waiting = yield* Effect.forEach(queued, (body, index) =>
        Effect.forkChild(trader.submit(body)).pipe(
          Effect.tap(() => world.passAfterAsleep(index + 1, 1, 0)),
        ),
      );

      assert.deepStrictEqual(yield* trader.quote(), BUSY);
      assert.deepStrictEqual(yield* trader.submit(latecomer), BUSY);
      assert.strictEqual(distinctSent(), 1);

      world.land(world.lastSent);
      yield* TestClock.adjust("1 second");
      const [first, ...behind] = waiting;

      assert(first);
      const served = yield* Fiber.join(first);

      assert.deepStrictEqual(served, Pending.make({ hash: world.lastHash }));
      assert.strictEqual(distinctSent(), 2);

      yield* world.passAfterAsleep(behind.length, 1);
      const unserved = yield* Effect.forEach(behind, Fiber.join);

      assert.deepStrictEqual(
        unserved,
        behind.map(() => Expired.make({})),
      );
      assert.strictEqual(distinctSent(), 2);
    }),
  );

  it.effect(
    "sends a trade while the network takes 650 ms to answer",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;
        const trader = yield* world.open().visit();
        const signed = yield* trader.signed(1_001n);
        world.slowNetwork(650);

        const sent = yield* trader.submit(signed);

        assert.deepStrictEqual(sent, Pending.make({ hash: world.lastHash }));
      }),
    15_000,
  );

  it.effect("quotes while another visit closes the last trade", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      yield* trader.submit(yield* trader.signed(1_001n));
      world.land(world.lastSent);
      yield* TestClock.adjust("60 seconds");

      const closing = world.halt("getTransaction", "before");
      const first = yield* Effect.forkChild(trader.quote());
      yield* closing.reached;
      const second = yield* trader.quote();
      yield* closing.resume;

      assert.strictEqual(second._tag, "Quoted");
      assert.strictEqual((yield* Fiber.join(first))._tag, "Quoted");
    }),
  );

  it.effect("signs once when stalled work is replaced", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const elsewhere = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);
      const stalled = world.halt("simulateTransaction", "before");
      const work = yield* Effect.forkChild(trader.submit(signed));

      yield* stalled.reached;
      yield* world.expireTickets;
      const retried = yield* Effect.forkChild(elsewhere.submit(signed));

      yield* world.passAfterAsleep(1, 1, 0);
      yield* stalled.resume;
      yield* world.passAfterAsleep(2, 1, 0);
      const replacement = world.halt("simulateTransaction", "before");
      yield* world.passAfterAsleep(2, 1);

      assert.deepStrictEqual(yield* Fiber.join(work), Pending.make({}));
      yield* replacement.resume;
      assert.deepStrictEqual(
        yield* Fiber.join(retried),
        Pending.make({ hash: world.lastHash }),
      );
      assert.strictEqual(distinctSent(), 1);
    }),
  );

  it.effect("calls replaced work pending while the Market is restored", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const elsewhere = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);
      const stalled = world.halt("simulateTransaction", "before");
      const work = yield* Effect.forkChild(trader.submit(signed));

      yield* stalled.reached;
      yield* world.expireTickets;
      yield* world.expireClaims;
      world.chain.simulated = archived;
      world.chain.restored = () => ready(footprint(0, "2"));
      const retried = yield* Effect.forkChild(elsewhere.submit(signed));

      yield* world.passAfterAsleep(1, 1, 0);
      const restore = world.lastSent;
      yield* stalled.resume;
      yield* world.passAfterAsleep(2, 1);

      assert.deepStrictEqual(yield* Fiber.join(work), Pending.make({}));

      yield* world.passAfterAsleep(1, 1, 0);
      world.land(restore);
      world.chain.simulated = () => ready();
      yield* world.passAfterAsleep(1, 1);

      assert.deepStrictEqual(
        yield* Fiber.join(retried),
        Pending.make({ hash: world.lastHash }),
      );
      assert.notStrictEqual(world.lastSent, restore);
    }),
  );

  it.effect("signs nothing once its place lapses behind another payer", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);

      const work = yield* world.whileLocked(
        "fee_budget",
        Effect.gen(function* () {
          const reserving = yield* Effect.forkChild(trader.submit(signed));

          yield* world.untilBlocked;
          yield* world.lapseTickets;

          return reserving;
        }),
      );

      yield* world.passAfterAsleep(1, 1);

      assert.deepStrictEqual(yield* Fiber.join(work), BUSY);
      assert.deepStrictEqual(world.chain.sent, []);
    }),
  );

  it.effect.each(stalls)(
    "stops waiting when $table never answers",
    ({ table, limits, answer }) =>
      Effect.gen(function* () {
        yield* world.startClock;
        const trader = yield* world.open().visit();
        const signed = yield* trader.signed(1_001n);

        const stopped = yield* world.whileLocked(
          table,
          Effect.gen(function* () {
            const work = yield* Effect.forkChild(trader.submit(signed));

            yield* world.untilBlocked;
            yield* Effect.forEach(limits, (seconds) =>
              world.passAfterAsleep(1, seconds),
            );

            return yield* Fiber.join(work);
          }),
        );

        assert.deepStrictEqual(stopped, answer);
      }),
  );

  it.effect("calls a trade pending when its send never answers", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);
      const stalled = world.halt("sendTransaction", "after");
      const work = yield* Effect.forkChild(trader.submit(signed));

      yield* stalled.reached;

      assert.deepStrictEqual(yield* trader.submit(signed), Pending.make({}));

      yield* TestClock.adjust("20 seconds");
      const unanswered = yield* Fiber.join(work);

      assert.deepStrictEqual(
        unanswered,
        Pending.make({ hash: world.lastHash }),
      );
    }),
  );

  it.effect.each(simulations)("calls a trade $name", ({ simulated, answer }) =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);
      world.chain.simulated = simulated;
      world.chain.restored = () => ({
        ...ready(footprint(0, "2", 3_000_000)),
        minResourceFee: "3000000",
      });

      assert.deepStrictEqual(yield* trader.submit(signed), answer);
      assert.deepStrictEqual(world.chain.sent, []);
    }),
  );
});

describe("pausing shared capacity", () => {
  it.effect("pauses trades without pausing payouts or recovery", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const sent = yield* trader.signed(1_001n);
      const unsent = yield* trader.signed(2_001n);
      yield* trader.submit(sent);
      const { lastHash, lastSent } = world;

      yield* world.setPaused("sponsorship", true);
      world.land(lastSent);

      const recovered = yield* trader.submit(sent);
      const refused = yield* trader.submit(unsent);
      const quoted = yield* trader.quote();

      assert(SponsorshipAnswer.guards.Settled(recovered));
      assert.strictEqual(recovered.hash, lastHash);
      assert.deepStrictEqual(refused, Unavailable.make({}));
      assert.deepStrictEqual(quoted, Unavailable.make({}));
      assert.strictEqual(distinctSent(), 1);

      const payout = yield* world.internal(({ fund }) => fund(derived.account));

      assert.strictEqual(payout, "Pending");

      yield* world.setPaused("sponsorship", false);

      assert.strictEqual((yield* trader.submit(unsent))._tag, "Pending");
    }),
  );

  it.effect("pauses payouts without pausing trades", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      yield* world.setPaused("funding", true);

      const payout = yield* world.internal(({ fund }) => fund(derived.account));
      const bought = yield* trader.submit(yield* trader.signed(1_001n));

      assert.strictEqual(payout, "Unavailable");
      assert.strictEqual(bought._tag, "Pending");
    }),
  );

  it.effect("alerts and turns everyone away once the day's fees are gone", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);
      yield* trader.submit(signed);
      world.land(world.lastSent);
      const settled = yield* trader.submit(signed);
      yield* world.spendDailyBudget;

      const { value: quoted, logs } = yield* logsDuring(trader.quote());
      const payout = yield* world.internal(({ fund }) => fund(derived.account));

      assert.strictEqual(settled._tag, "Settled");
      assert.deepStrictEqual(quoted, Unavailable.make({}));
      assert.deepInclude(logs[0], { alert: "fee-budget-exhausted" });
      assert.strictEqual(payout, "Unavailable");
    }),
  );
});

describe("admitting internal work", () => {
  it.effect("creates accounts only for registrations on record", () =>
    Effect.gen(function* () {
      yield* world.startClock;

      const unknown = yield* Effect.flip(
        world.internal(({ create }) => create(crypto.randomUUID())),
      );

      world.chain.executables.delete(derived.account);
      const known = yield* world.internal(({ create }) => create(REGISTRATION));

      assert.deepStrictEqual(
        unknown,
        new NotAdmitted({ record: "registration" }),
      );
      assert.deepStrictEqual(known, Pending.make({ hash: world.lastHash }));
    }),
  );

  it.effect("pays only accounts whose creation is on record", () =>
    Effect.gen(function* () {
      yield* world.startClock;

      const refusal = yield* Effect.flip(
        world.internal(({ fund }) => fund(market)),
      );

      assert.deepStrictEqual(refusal, new NotAdmitted({ record: "creation" }));
    }),
  );
});
