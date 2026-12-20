import { type Duration, Effect, Fiber } from "effect";

export const answerWithin =
  <B>(limit: Duration.Input, otherwise: Effect.Effect<B>) =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(work);

      return yield* Fiber.join(fiber).pipe(
        Effect.timeoutOrElse({ duration: limit, orElse: () => otherwise }),
        Effect.onExit(() => Effect.sync(() => fiber.interruptUnsafe())),
      );
    });
