import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { Console, Effect, Layer, Schema } from "effect";

import { InvalidRequest } from "./release-errors.ts";
import { ReleaseDirectory } from "./release-files.ts";
import { HouseChain } from "./house/chain.ts";
import { Attempts } from "./house/journal.ts";
import { listRound } from "./house/listing.ts";
import { ListingRequest } from "./house/terms.ts";
import { StellarCli } from "./stellar-cli.ts";

const USAGE =
  "list:round --market btc --release <manifest path> --journal <directory> --signer <alias> --start <unix seconds on the 300 s grid>";

const parseRequest = Effect.fn("parseRequest")(function* (
  args: ReadonlyArray<string>,
) {
  const invalid = new InvalidRequest({ problem: `expected ${USAGE}` });

  const { values } = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: false,
        options: {
          market: { type: "string" },
          release: { type: "string" },
          journal: { type: "string" },
          signer: { type: "string" },
          start: { type: "string" },
        },
      }),
    catch: () => invalid,
  });

  return yield* Schema.decodeUnknownEffect(ListingRequest)(values).pipe(
    Effect.mapError(() => invalid),
  );
});

const main = Effect.gen(function* () {
  const request = yield* parseRequest(process.argv.slice(2));

  const outcome = yield* listRound(request).pipe(
    Effect.provide(
      Layer.mergeAll(
        HouseChain.cli(request.signer).pipe(Layer.provide(StellarCli.layer)),
        Attempts.directory(resolve(request.journal)),
      ),
    ),
  );

  yield* Effect.sync(() =>
    process.stdout.write(`${JSON.stringify(outcome)}\n`),
  );
});

await Effect.runPromise(
  main.pipe(
    Effect.provideService(ReleaseDirectory, process.cwd()),
    Effect.catch((error) =>
      Console.error(error.message).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
