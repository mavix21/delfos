import { trade, treasuryPayment } from "@delfos/account/test/submissions";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { TestClock } from "effect/testing";

import { CHARGED, PROPOSED_FEE, relayerWorld, request } from "./test/world.ts";

const world = relayerWorld();

const oneMore = { dailyFeeBudget: PROPOSED_FEE + CHARGED };

const alertsDuring = <A, E>(work: Effect.Effect<A, E>) => {
  const alerts: Array<string> = [];

  const collector = Logger.make(({ message }) => {
    alerts.push(String(message));
  });

  return work.pipe(
    Effect.provide(Logger.layer([collector])),
    Effect.map((value) => ({ value, alerts })),
  );
};

describe("sharing one daily fee budget", () => {
  it.effect(
    "lets one payer take the last of the budget and pauses the rest",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;

        const { value: raced, alerts } = yield* alertsDuring(
          Effect.forEach(
            [trade("buy"), treasuryPayment],
            (submission) =>
              world.relayer(
                ({ submit }) => submit(request(submission)),
                oneMore,
              ),
            { concurrency: "unbounded" },
          ),
        );

        assert.deepStrictEqual(raced.map(({ _tag }) => _tag).toSorted(), [
          "Exhausted",
          "Pending",
        ]);
        assert.strictEqual(world.chain.sent.length, 1);
        assert.deepStrictEqual(alerts, [
          "Sponsorship paused: daily fee budget exhausted",
        ]);

        world.land(world.lastSent);

        yield* world.relayer(({ recover }) => recover, oneMore);

        const budget = yield* world.relayer(({ budget }) => budget, oneMore);

        const refused = yield* Effect.forEach(
          [trade("sell"), treasuryPayment],
          (submission) =>
            world.relayer(({ submit }) => submit(request(submission)), oneMore),
        );

        assert.deepInclude(budget, {
          charged: CHARGED,
          reserved: 0n,
          paused: true,
        });
        assert.deepStrictEqual(
          refused.map(({ _tag }) => _tag),
          ["Exhausted", "Exhausted"],
        );

        yield* TestClock.adjust("1 day");

        const nextDay = yield* world.relayer(
          ({ submit }) => submit(request(treasuryPayment)),
          oneMore,
        );

        assert.strictEqual(nextDay._tag, "Pending");
      }),
  );

  it.effect("counts what the ledger charged earlier that day", () =>
    Effect.gen(function* () {
      const spent = { dailyFeeBudget: PROPOSED_FEE + CHARGED - 1n };
      yield* world.startClock;
      yield* world.relayer(
        ({ submit }) => submit(request(trade("buy"))),
        spent,
      );
      world.land(world.lastSent);

      const refused = yield* world.relayer(
        ({ submit }) => submit(request(trade("sell"))),
        spent,
      );

      assert.strictEqual(refused._tag, "Exhausted");
      assert.strictEqual(world.chain.sent.length, 1);
    }),
  );

  it.effect("carries an open liability across midnight", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));
      yield* TestClock.adjust("1 day");

      const refused = yield* world.relayer(
        ({ submit }) => submit(request(treasuryPayment)),
        oneMore,
      );

      assert.strictEqual(refused._tag, "Exhausted");
    }),
  );
});
