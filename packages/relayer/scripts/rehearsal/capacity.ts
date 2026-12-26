import { Effect, Ref } from "effect";

import { sharedCapacity } from "../../src/shared-capacity.ts";
import { requireThat, xlm } from "./report.ts";
import type { Stage } from "./stage.ts";

export const TEN_TRADES_CEILING = 36_000_000n;

type Capacity = Effect.Success<typeof sharedCapacity>;

export const watchCapacity = Effect.fn("watchCapacity")(function* <A, E, R>(
  { shared }: Stage,
  customers: number,
  traffic: Effect.Effect<A, E, R>,
) {
  const samples = yield* Ref.make<ReadonlyArray<Capacity>>([]);

  const sampling = sharedCapacity.pipe(
    Effect.tap((sample) =>
      Ref.update(samples, (earlier) => [...earlier, sample]),
    ),
    Effect.andThen(Effect.sleep("1 second")),
    Effect.forever,
    Effect.provide(shared),
  );

  const result = yield* Effect.raceFirst(traffic, sampling);
  const taken = yield* Ref.get(samples);

  const lowest = taken
    .map(({ remainingFeeStroops }) => BigInt(remainingFeeStroops))
    .reduce((least, left) => (left < least ? left : least));

  yield* requireThat(
    "the fee budget covers as many new customers again at their ceilings",
    lowest >= BigInt(customers) * TEN_TRADES_CEILING &&
      taken.every(({ feeBudgetExhausted }) => !feeBudgetExhausted),
    `${lowest} stroops left at the busiest moment`,
  );

  return {
    result,
    peak: {
      longestQueue: Math.max(...taken.map(({ queue }) => queue.waiting)),
      longestWaitSeconds: Math.max(
        ...taken.map(({ queue }) => queue.oldestSeconds),
      ),
      lowestBudgetXlm: xlm(lowest),
    },
  };
});
