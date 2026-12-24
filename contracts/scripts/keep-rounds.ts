import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { Console, Effect, Layer, Schema } from "effect";

import { TestnetRpc } from "./btc/rpc.ts";
import { Manifest } from "./btc/schema.ts";
import { HouseChain } from "./house/chain.ts";
import { Attempts } from "./house/journal.ts";
import { InvalidRelease } from "./house/listing.ts";
import { keepRounds } from "./keeper/keeper.ts";
import { ReleaseWatch } from "./keeper/release-watch.ts";
import { Reports } from "./keeper/reports.ts";
import { InvalidRequest } from "./release-errors.ts";
import { readBytes, ReleaseDirectory } from "./release-files.ts";
import { SignerAlias } from "./release-schema.ts";
import { StellarCli } from "./stellar-cli.ts";

const USAGE =
  "keep:rounds --release <manifest path> --journal <directory> --house <alias> --payer <another alias>";

const Request = Schema.Struct({
  release: Schema.NonEmptyString,
  journal: Schema.NonEmptyString,
  house: SignerAlias,
  payer: SignerAlias,
}).check(
  Schema.makeFilter(
    ({ house, payer }: { house: string; payer: string }) => house !== payer,
  ),
);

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
          release: { type: "string" },
          journal: { type: "string" },
          house: { type: "string" },
          payer: { type: "string" },
        },
      }),
    catch: () => invalid,
  });

  return yield* Schema.decodeUnknownEffect(Request)(values).pipe(
    Effect.mapError(() => invalid),
  );
});

const readManifest = Effect.fn("readManifest")(function* (path: string) {
  const bytes = yield* readBytes(path);

  return yield* Schema.decodeEffect(Schema.fromJsonString(Manifest))(
    bytes.toString("utf8"),
  ).pipe(Effect.mapError(() => new InvalidRelease({ path })));
});

const main = Effect.gen(function* () {
  const request = yield* parseRequest(process.argv.slice(2));
  const manifest = yield* readManifest(request.release);

  return yield* keepRounds(manifest, request).pipe(
    Effect.provide(
      Layer.mergeAll(
        HouseChain.cli(request.payer),
        ReleaseWatch.testnet(manifest),
        Attempts.directory(resolve(request.journal)),
        Reports.stdout,
      ).pipe(
        Layer.provideMerge(Layer.merge(StellarCli.layer, TestnetRpc.layer)),
      ),
    ),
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
