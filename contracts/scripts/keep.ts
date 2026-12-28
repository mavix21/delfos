import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { Config, Console, Effect, Layer, Schema } from "effect";

import { TestnetRpc } from "./btc/rpc.ts";
import { Manifest } from "./btc/schema.ts";
import { keepMatches } from "./football/keeper.ts";
import { HouseChain } from "./house/chain.ts";
import { Attempts } from "./house/journal.ts";
import { InvalidRelease } from "./house/listing.ts";
import { announceSpending } from "./keeper/announce.ts";
import { keepRounds, type Signers } from "./keeper/keeper.ts";
import { ReleaseWatch } from "./keeper/release-watch.ts";
import { dollars, lumens, Reports } from "./keeper/reports.ts";
import { InvalidRequest, reportFailure } from "./release-errors.ts";
import { readBytes, ReleaseDirectory } from "./release-files.ts";
import { ContractId, SignerAlias } from "./release-schema.ts";
import { StellarCli } from "./stellar-cli.ts";

const USAGE =
  "keep --release <manifest path> --journal <directory> --house <alias> --payer <another alias>";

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

const TESTNET_LUMENS = ContractId.make(
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
);

const readManifest = Effect.fn("readManifest")(function* (path: string) {
  const bytes = yield* readBytes(path);

  return yield* Schema.decodeEffect(Schema.fromJsonString(Manifest))(
    bytes.toString("utf8"),
  ).pipe(Effect.mapError(() => new InvalidRelease({ path })));
});

const addressOf = Effect.fn("addressOf")(function* (alias: SignerAlias) {
  const stellar = yield* StellarCli;

  return yield* stellar
    .run(["keys", "address", alias])
    .pipe(Effect.orElseSucceed(() => null));
});

const missingKeys = Effect.fn("missingKeys")(function* (
  manifest: Manifest,
  { house, payer }: Signers,
) {
  const stellar = yield* StellarCli;

  const isInstalled = yield* stellar
    .run(["--version"])
    .pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }));

  if (!isInstalled) return "the Stellar CLI is not installed";

  if ((yield* addressOf(house)) !== manifest.provider)
    return `${house} is not the key of the house ${manifest.provider}`;

  return (yield* addressOf(payer)) === null
    ? `there is no key named ${payer} to pay network fees`
    : null;
});

const announceSigners = Effect.fn("announceSigners")(function* (
  manifest: Manifest,
  { house, payer }: Signers,
) {
  const chain = yield* HouseChain;
  const payerAddress = yield* addressOf(payer);

  yield* Console.log("Keeping BTC rounds and football matches on testnet.");

  yield* Console.log(
    `${house} opens markets with ${dollars(yield* chain.balance(manifest.usdc, manifest.provider))} in test USDC and ${lumens(yield* chain.balance(TESTNET_LUMENS, manifest.provider))}.`,
  );

  if (payerAddress !== null)
    yield* Console.log(
      `${payer} pays the fees of prices, results and payouts with ${lumens(yield* chain.balance(TESTNET_LUMENS, payerAddress))}.`,
    );

  yield* Config.Redacted("FOOTBALL_DATA_TOKEN").pipe(
    Effect.catch(() =>
      Console.log(
        "FOOTBALL_DATA_TOKEN is not set, so a match result needs both the Premier League and TheSportsDB.",
      ),
    ),
  );
});

const main = Effect.gen(function* () {
  const request = yield* parseRequest(process.argv.slice(2));
  const manifest = yield* readManifest(request.release);
  const missing = yield* missingKeys(manifest, request);

  if (missing !== null)
    return yield* Console.log(
      `Watching only: ${missing}. Markets open and settle while the house runs its own keeper; the app and the indexer here follow them.`,
    );

  const chain = announceSpending.pipe(
    Layer.provide(HouseChain.cli(request.payer)),
    Layer.provideMerge(Reports.console),
  );

  yield* Effect.gen(function* () {
    yield* announceSigners(manifest, request).pipe(
      Effect.catch(({ message }) => Console.log(message)),
    );

    yield* Effect.all([keepRounds(manifest, request), keepMatches(request)], {
      concurrency: "unbounded",
      discard: true,
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        chain,
        ReleaseWatch.testnet(manifest),
        Attempts.directory(resolve(request.journal)),
      ).pipe(Layer.provideMerge(TestnetRpc.layer)),
    ),
  );
});

await Effect.runPromise(
  main.pipe(
    Effect.provide(StellarCli.layer),
    Effect.provideService(ReleaseDirectory, process.cwd()),
    Effect.catch(reportFailure),
  ),
);
