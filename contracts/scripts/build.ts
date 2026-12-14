import { Effect } from "effect";

import { lockedBuild } from "./locked-build.ts";
import { StellarCli } from "./stellar-cli.ts";

await Effect.runPromise(
  lockedBuild.pipe(
    Effect.provide(StellarCli.layer),
    Effect.tapError((error) => Effect.logError(error.message)),
    Effect.catch(() => Effect.sync(() => (process.exitCode = 1))),
  ),
);
