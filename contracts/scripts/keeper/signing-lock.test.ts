import { assert, it } from "@effect/vitest";
import { Effect, Fiber, Ref } from "effect";
import { TestClock } from "effect/testing";

import { SigningLockLost, whileLockHeld } from "./signing-lock.ts";

it.effect("stops a stalled holder before the next holder signs", () =>
  Effect.gen(function* () {
    const stalled = yield* Ref.make(false);
    const signing = yield* Ref.make<ReadonlyArray<string>>([]);

    const sign = (keeper: string) =>
      Effect.acquireUseRelease(
        Ref.update(signing, (active) => [...active, keeper]),
        () => Effect.never,
        () =>
          Ref.update(signing, (active) =>
            active.filter((name) => name !== keeper),
          ),
      );

    const check = Ref.get(stalled).pipe(
      Effect.flatMap((isStalled) =>
        isStalled
          ? Effect.never.pipe(Effect.onInterrupt(() => Effect.never))
          : Effect.void,
      ),
    );

    const first = yield* Effect.forkChild(
      whileLockHeld({ check, onLost: Effect.void }, sign("first")),
    );

    yield* TestClock.adjust("21 seconds");
    assert.deepStrictEqual(yield* Ref.get(signing), ["first"]);

    yield* Ref.set(stalled, true);

    yield* Effect.forkChild(
      whileLockHeld(
        { check: Effect.void, onLost: Effect.void },
        sign("second"),
      ),
    );

    yield* TestClock.adjust("15 seconds");
    assert.deepStrictEqual(yield* Ref.get(signing), []);
    assert.instanceOf(yield* Effect.flip(Fiber.join(first)), SigningLockLost);

    yield* TestClock.adjust("6 seconds");
    assert.deepStrictEqual(yield* Ref.get(signing), ["second"]);
  }),
);
