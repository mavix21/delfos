import { databaseLayer } from "@delfos/relayer/database";
import { Config, Console, Effect, Layer, Predicate, Schedule } from "effect";

import { advance } from "./index.ts";
import { EventSource } from "./scan.ts";

const follow = Effect.gen(function* () {
  const batch = yield* advance.pipe(
    Effect.retry({
      schedule: Schedule.spaced("3 seconds"),
      times: 3,
      while: Predicate.isTagged("ScanFailed"),
    }),
  );

  if (batch === null) return yield* Effect.sleep("4 seconds");

  yield* Console.log(JSON.stringify(batch));
});

const main = Effect.gen(function* () {
  const url = yield* Config.Redacted("DATABASE_URL");

  return yield* Effect.forever(follow).pipe(
    Effect.provide(Layer.merge(databaseLayer(url), EventSource.testnet)),
  );
});

await Effect.runPromise(
  main.pipe(
    Effect.catch((error) =>
      Console.error(error._tag).pipe(
        Effect.andThen(
          Effect.sync(() => {
            process.exitCode = 1;
          }),
        ),
      ),
    ),
  ),
);
