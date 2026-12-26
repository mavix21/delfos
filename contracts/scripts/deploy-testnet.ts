import { resolve } from "node:path";

import { Effect } from "effect";

import { reportFailure } from "./release-errors.ts";
import { release } from "./release.ts";
import { ReleaseDirectory } from "./release-files.ts";
import { parseRequest } from "./release-request.ts";
import { StellarCli } from "./stellar-cli.ts";

const main = Effect.gen(function* () {
  const request = yield* parseRequest(process.argv.slice(2));
  const manifest = yield* release(request);

  yield* Effect.sync(() => process.stdout.write(manifest));
});

await Effect.runPromise(
  main.pipe(
    Effect.provide(StellarCli.layer),
    Effect.provideService(ReleaseDirectory, resolve(import.meta.dirname, "..")),
    Effect.catch(reportFailure),
  ),
);
