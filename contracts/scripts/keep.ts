import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { withSigningLock } from "@delfos/relayer/signing-lock";
import { Config, Console, Effect, Layer, Schema } from "effect";

import { TestnetRpc } from "./btc/rpc.ts";
import { Manifest } from "./btc/schema.ts";
import { MATCH_SEED } from "./football/chain.ts";
import { keepMatches } from "./football/keeper.ts";
import { MOST_UNRESOLVED } from "./football/listings.ts";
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
  "keep --release <manifest path> --journal <directory> --house <alias> --payer <another alias> [--exclusive]";

const Request = Schema.Struct({
  release: Schema.NonEmptyString,
  journal: Schema.NonEmptyString,
  house: SignerAlias,
  payer: SignerAlias,
  exclusive: Schema.Boolean,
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
          exclusive: { type: "boolean", default: false },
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
});

const shouldListMatches = Effect.gen(function* () {
  const isAllowed = yield* Config.Boolean("LIST_MATCHES").pipe(
    Config.withDefault(true),
    Effect.mapError(
      () => new InvalidRequest({ problem: "LIST_MATCHES must be on or off" }),
    ),
  );

  if (!(yield* Effect.isSuccess(Config.Redacted("FOOTBALL_DATA_TOKEN")))) {
    yield* Console.log(
      "FOOTBALL_DATA_TOKEN is not set, so no new match is listed and a match result needs both the Premier League and TheSportsDB.",
    );

    return false;
  }

  yield* Console.log(
    isAllowed
      ? `Upcoming matches are listed on their own with ${dollars(MATCH_SEED)} each, up to ${MOST_UNRESOLVED} unresolved at once. LIST_MATCHES=off stops that.`
      : "LIST_MATCHES is off, so no new match is listed.",
  );

  return isAllowed;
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

  const keep = Effect.gen(function* () {
    yield* announceSigners(manifest, request).pipe(
      Effect.catch(({ message }) => Console.log(message)),
    );

    const listsMatches = yield* shouldListMatches;

    yield* Effect.all(
      [keepRounds(manifest, request), keepMatches(request, listsMatches)],
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        chain,
        ReleaseWatch.testnet(manifest),
        Attempts.directory(resolve(request.journal)),
      ).pipe(Layer.provideMerge(TestnetRpc.layer)),
    ),
  );

  yield* request.exclusive ? withSigningLock(keep) : keep;
});

await Effect.runPromise(
  main.pipe(
    Effect.provide(StellarCli.layer),
    Effect.provideService(ReleaseDirectory, process.cwd()),
    Effect.catch(reportFailure),
  ),
);
