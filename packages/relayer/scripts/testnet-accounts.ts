import { Horizon, NotFoundError } from "@stellar/stellar-sdk";
import { Effect, Option, Schedule } from "effect";

import { SetupFailed } from "./setup-failed.ts";

const REQUEST_TIMEOUT = "20 seconds";

export const horizon = new Horizon.Server(
  "https://horizon-testnet.stellar.org",
);

export const ensureAccount = Effect.fn("ensureAccount")(function* (
  address: string,
) {
  if (Option.isSome(yield* loadAccount(address))) return false;

  yield* requestFunding(address).pipe(
    Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 2 }),
  );

  return true;
});

export const loadAccount = (address: string) =>
  Effect.tryPromise({
    try: () =>
      horizon
        .loadAccount(address)
        .then(Option.some, (cause) =>
          cause instanceof NotFoundError
            ? Option.none()
            : Promise.reject(cause),
        ),
    catch: () =>
      new SetupFailed({
        problem: `Horizon did not answer for ${address}. Run setup again.`,
      }),
  });

const requestFunding = Effect.fn("requestFunding")(function* (address: string) {
  const failed = new SetupFailed({
    problem: `Friendbot did not fund ${address}. Run setup again.`,
  });

  yield* Effect.tryPromise({
    try: (signal) =>
      fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal }),
    catch: () => failed,
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () => Effect.fail(failed),
    }),
  );

  if (Option.isNone(yield* loadAccount(address))) return yield* failed;
});
