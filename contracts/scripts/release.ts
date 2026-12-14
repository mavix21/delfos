import { join } from "node:path";

import { Clock, Effect, Schema } from "effect";

import { lockedBuild } from "./locked-build.ts";
import {
  CutoffPassed,
  DeploymentMismatch,
  DeploymentUnconfirmed,
  DeploymentUnreadable,
  InvalidRequest,
  InvalidRules,
  NetworkMismatch,
} from "./release-errors.ts";
import {
  publish,
  readBytes,
  sha256,
  temporaryDirectory,
} from "./release-files.ts";
import {
  ContractId,
  FixtureRules,
  Manifest,
  MarketConfig,
  TESTNET_FLAGS,
  TESTNET_USDC,
  TESTNET_USDC_ASSET,
  type Digest,
  type ReleaseRequest,
  type SignerAlias,
} from "./release-schema.ts";
import { StellarCli } from "./stellar-cli.ts";

const readRules = Effect.fn("readRules")(function* (request: ReleaseRequest) {
  const bytes = yield* readBytes(request.rules);

  const rules = yield* Schema.decodeEffect(FixtureRules, {
    onExcessProperty: "error",
  })(bytes.toString("utf8")).pipe(
    Effect.mapError(
      () =>
        new InvalidRules({
          problem: "expected a void-only mode, a cutoff and a Void resolution",
        }),
    ),
  );

  if (rules.cutoff !== request.cutoff) {
    return yield* new InvalidRules({
      problem: "the cutoff differs from --cutoff",
    });
  }

  return bytes;
});

const deriveId = Effect.fn("deriveId")(function* (args: ReadonlyArray<string>) {
  const stellar = yield* StellarCli;

  const output = yield* stellar.run([
    "contract",
    "id",
    ...args,
    ...TESTNET_FLAGS,
  ]);

  return yield* Schema.decodeEffect(ContractId)(output);
});

const create = Effect.fn("create")(function* (
  request: ReleaseRequest,
  market: ContractId,
  rulesHash: Digest,
) {
  const stellar = yield* StellarCli;
  const unconfirmed = new DeploymentUnconfirmed({ market });

  const created = yield* stellar
    .run([
      "contract",
      "deploy",
      "--wasm",
      "dist/market.wasm",
      "--source-account",
      request.source,
      "--salt",
      request.salt,
      ...TESTNET_FLAGS,
      "--",
      "--rules-hash",
      rulesHash,
      "--cutoff",
      String(request.cutoff),
      "--provider",
      request.provider,
      "--fee-bps",
      String(request.fee_bps),
    ])
    .pipe(Effect.mapError(() => unconfirmed));

  if (created !== market) {
    return yield* unconfirmed;
  }
});

const fetchDigest = Effect.fn("fetchDigest")(function* (market: ContractId) {
  const stellar = yield* StellarCli;
  const downloaded = join(yield* temporaryDirectory, "market.wasm");

  yield* stellar.run([
    "contract",
    "fetch",
    "--id",
    market,
    "--out-file",
    downloaded,
    ...TESTNET_FLAGS,
  ]);

  return sha256(yield* readBytes(downloaded));
});

const readConfig = Effect.fn("readConfig")(function* (
  source: SignerAlias,
  market: ContractId,
) {
  const stellar = yield* StellarCli;

  const output = yield* stellar.run([
    "contract",
    "invoke",
    "--id",
    market,
    "--source-account",
    source,
    "--send=no",
    ...TESTNET_FLAGS,
    "--",
    "config",
  ]);

  return yield* Schema.decodeEffect(MarketConfig)(output);
});

export const release = Effect.fn("release")(function* (
  request: ReleaseRequest,
) {
  const rules = yield* readRules(request);

  if (
    request.mode === "create" &&
    request.cutoff * 1000 <= (yield* Clock.currentTimeMillis)
  ) {
    return yield* new CutoffPassed({ cutoff: request.cutoff });
  }

  yield* lockedBuild;

  const wasmHash = sha256(yield* readBytes("dist/market.wasm"));
  const rulesHash = sha256(rules);
  const asset = yield* deriveId(["asset", "--asset", TESTNET_USDC_ASSET]);

  if (asset !== TESTNET_USDC) {
    return yield* new NetworkMismatch({ asset });
  }

  const market = yield* deriveId([
    "wasm",
    "--source-account",
    request.source,
    "--salt",
    request.salt,
  ]);

  if (request.provider === String(market)) {
    return yield* new InvalidRequest({
      problem: "the provider cannot be the market",
    });
  }

  if (request.mode === "create") {
    yield* create(request, market, rulesHash);
  }

  const unreadable = () => new DeploymentUnreadable({ market });

  const deployedHash = yield* fetchDigest(market).pipe(
    Effect.scoped,
    Effect.mapError(unreadable),
  );

  if (deployedHash !== wasmHash) {
    return yield* new DeploymentMismatch({ market, field: "wasm_sha256" });
  }

  const config = yield* readConfig(request.source, market).pipe(
    Effect.mapError(unreadable),
  );

  const expected = {
    rules_hash: rulesHash,
    cutoff: request.cutoff,
    resolver: null,
    usdc: TESTNET_USDC,
    provider: request.provider,
    fee_bps: request.fee_bps,
  } as const;

  const fields = [
    "rules_hash",
    "cutoff",
    "resolver",
    "usdc",
    "provider",
    "fee_bps",
  ] as const;

  for (const field of fields) {
    if (config[field] !== expected[field]) {
      return yield* new DeploymentMismatch({ market, field });
    }
  }

  const manifest: Manifest = {
    network: "testnet",
    market,
    wasm_sha256: wasmHash,
    ...expected,
    mode: "void-only",
  };

  const json = `${JSON.stringify(manifest, null, 2)}\n`;

  yield* publish(`rules-${rulesHash}.json`, rules);
  yield* publish("testnet.json", json);

  return json;
});
