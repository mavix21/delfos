import { assert, it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { topUp } from "./top-up.ts";

it.effect(
  "buys only what is missing, clear of each round's opening window",
  () =>
    Effect.gen(function* () {
      const purchases: Array<number> = [];

      yield* TestClock.setTime(1_798_427_100_000);

      const buy = Effect.gen(function* () {
        purchases.push((yield* Clock.currentTimeMillis) / 1000 - 1_798_427_100);
        yield* Effect.sleep("100 seconds");
      });

      const topping = yield* topUp(500, 100, Effect.succeed(240), buy).pipe(
        Effect.forkChild,
      );

      yield* TestClock.adjust("15 minutes");
      yield* Fiber.join(topping);

      assert.deepStrictEqual(purchases, [105, 205, 405]);
    }),
);
