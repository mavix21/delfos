import { Config, Console, Effect } from "effect";

import { databaseLayer, migrate } from "../src/database.ts";
import { runCommand } from "./command.ts";

await runCommand(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL");
    const applied = yield* migrate.pipe(Effect.provide(databaseLayer(url)));

    yield* Console.log(`Applied ${applied.length} pending migration(s).`);
  }),
  "The migrations did not apply: ",
);
