import { Config, Console, Effect } from "effect";

import { databaseLayer, migrate } from "../src/database.ts";

await Effect.runPromise(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL");
    const applied = yield* migrate.pipe(Effect.provide(databaseLayer(url)));

    yield* Console.log(`Applied ${applied.length} pending migration(s).`);
  }).pipe(
    Effect.catch((error) =>
      Console.error(`The migrations did not apply: ${error.message}`).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
