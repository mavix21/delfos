import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { Console, Effect, Layer, Schema } from "effect";

import { releaseBtc } from "./btc/release.ts";
import { Rehearsal } from "./btc/rehearsal-service.ts";
import { TestnetRpc } from "./btc/rpc.ts";
import { BtcRequest } from "./btc/schema.ts";
import { InvalidRequest } from "./release-errors.ts";
import { ReleaseDirectory } from "./release-files.ts";
import { StellarCli } from "./stellar-cli.ts";

const USAGE =
  "release:testnet --mode create --source <deployer alias> --provider <house G address> --salt <64 hex characters> | --mode verify | --mode renew --source <alias>";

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
          mode: { type: "string" },
          source: { type: "string" },
          provider: { type: "string" },
          salt: { type: "string" },
        },
      }),
    catch: () => invalid,
  });

  return yield* Schema.decodeUnknownEffect(BtcRequest, {
    onExcessProperty: "error",
  })(values).pipe(Effect.mapError(() => invalid));
});

const main = Effect.gen(function* () {
  const request = yield* parseRequest(process.argv.slice(2));
  const report = yield* releaseBtc(request);

  yield* Effect.sync(() =>
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`),
  );
});

await Effect.runPromise(
  main.pipe(
    Effect.provide(
      Layer.mergeAll(StellarCli.layer, TestnetRpc.layer, Rehearsal.layer),
    ),
    Effect.provideService(ReleaseDirectory, resolve(import.meta.dirname, "..")),
    Effect.catch((error) =>
      Console.error(error.message).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
