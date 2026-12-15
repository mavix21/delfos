import { isDeepStrictEqual } from "node:util";

import { Console, Effect, Schema } from "effect";

import {
  FEE_CAP_STROOPS,
  RELEASE_FEE_BPS,
  Release,
  ROUND_LENGTH,
} from "../house/terms.ts";
import { ReleaseDrift } from "../house/listing.ts";
import { lockedBuild } from "../locked-build.ts";
import { InvalidRequest, NetworkMismatch } from "../release-errors.ts";
import { publish, readBytes, readOptional, sha256 } from "../release-files.ts";
import {
  TESTNET_FLAGS,
  TESTNET_USDC,
  TESTNET_USDC_ASSET,
} from "../release-schema.ts";
import { liveCapture } from "./capture.ts";
import {
  contractId,
  deriveSalt,
  ensureCode,
  ensureContract,
  publicKey,
  verifyDeployedFactory,
  verifyDeployment,
} from "./deployment.ts";
import {
  LifetimeTooShort,
  ManifestMissing,
  ReleaseConflict,
} from "./errors.ts";
import { gateFeeds, PINNED_FEEDS } from "./feeds.ts";
import { accountKey, instanceWasm, ledgerState } from "./ledger.ts";
import { renewLifetimes, requireLifetimes } from "./lifetimes.ts";
import { rehearse } from "./rehearsal.ts";
import {
  Manifest,
  MANIFEST_NAME,
  type BtcRequest,
  type CreateRequest,
} from "./schema.ts";
import { networkSettings } from "./settings.ts";
import { run } from "./stellar.ts";

const MANIFEST_PATH = `deployments/${MANIFEST_NAME}`;

const builtCode = Effect.gen(function* () {
  yield* lockedBuild;

  return {
    factory_wasm: sha256(yield* readBytes("dist/factory.wasm")),
    resolver_wasm: sha256(yield* readBytes("dist/resolver.wasm")),
    market_wasm: sha256(yield* readBytes("dist/market.wasm")),
  };
});

const assertUsdc = Effect.gen(function* () {
  const asset = yield* run([
    "contract",
    "id",
    "asset",
    "--asset",
    TESTNET_USDC_ASSET,
    ...TESTNET_FLAGS,
  ]);

  if (asset !== TESTNET_USDC) return yield* new NetworkMismatch({ asset });
});

const publishedManifest = Effect.gen(function* () {
  const bytes = yield* readOptional(MANIFEST_PATH);

  if (bytes === null) return null;

  return yield* Schema.decodeEffect(Schema.fromJsonString(Manifest))(
    bytes.toString("utf8"),
  );
});

const requiredManifest = Effect.gen(function* () {
  const manifest = yield* publishedManifest;

  if (manifest === null) {
    return yield* new ManifestMissing({ path: MANIFEST_PATH });
  }

  return manifest;
});

const identities = Effect.fn("identities")(function* (
  deployer: string,
  provider: string,
  salt: string,
) {
  const factorySalt = deriveSalt("factory", salt);
  const resolverSalt = deriveSalt("resolver", salt);

  return {
    deployer,
    provider,
    factorySalt,
    resolverSalt,
    factory: yield* contractId(deployer, factorySalt),
    resolver: yield* contractId(deployer, resolverSalt),
  };
});

const assertSameRelease = Effect.fn("assertSameRelease")(function* (
  published: Manifest | null,
  candidate: Release,
  salt: string,
) {
  if (published === null) return;

  for (const field of [
    "factory",
    "resolver",
    "provider",
    "factory_wasm",
    "resolver_wasm",
    "market_wasm",
  ] as const) {
    if (published[field] !== candidate[field]) {
      return yield* new ReleaseConflict({ field });
    }
  }

  if (published.salt !== salt) {
    return yield* new ReleaseConflict({ field: "salt" });
  }

  for (const [entry, contract] of [
    ["Factory instance", published.factory],
    ["Resolver instance", published.resolver],
  ] as const) {
    if (!(yield* instanceWasm(contract)).deployed) {
      return yield* new LifetimeTooShort({ entry, remaining: 0 });
    }
  }
});

const create = Effect.fn("create")(function* (request: CreateRequest) {
  const code = yield* builtCode;

  yield* assertUsdc;

  const deployer = yield* publicKey(request.source);
  const ids = yield* identities(deployer, request.provider, request.salt);

  const release: Release = {
    network: "testnet",
    factory: ids.factory,
    resolver: ids.resolver,
    usdc: TESTNET_USDC,
    provider: request.provider,
    fee_bps: RELEASE_FEE_BPS,
    ...code,
  };

  yield* assertSameRelease(yield* publishedManifest, release, request.salt);

  const [house] = (yield* ledgerState([accountKey(request.provider)])).entries;

  if (house?.value === null) {
    return yield* new InvalidRequest({
      problem: "the provider is not a funded account",
    });
  }

  const settings = yield* networkSettings;

  yield* Console.error("Checking the live feeds against the pinned clients");

  const close = yield* gateFeeds;

  yield* Console.error("Rehearsing listing and resolution on live feed state");

  const rehearsal = yield* rehearse(ids, close, settings);

  yield* Console.error("Deploying what is missing");
  yield* ensureCode(request.source, "market", code.market_wasm);
  yield* ensureCode(request.source, "resolver", code.resolver_wasm);
  yield* ensureCode(request.source, "factory", code.factory_wasm);

  if (
    !(yield* instanceWasm(ids.factory)).deployed &&
    (yield* instanceWasm(ids.resolver)).deployed
  ) {
    return yield* new ReleaseDrift({ field: "a Resolver without its factory" });
  }

  yield* ensureContract({
    source: request.source,
    contract: ids.factory,
    wasm: code.factory_wasm,
    salt: ids.factorySalt,
    args: [
      "--provider",
      request.provider,
      "--resolver",
      ids.resolver,
      "--resolver-hash",
      code.resolver_wasm,
      "--market-hash",
      code.market_wasm,
      "--fee-bps",
      String(RELEASE_FEE_BPS),
    ],
  });
  yield* verifyDeployedFactory(release);
  yield* ensureContract({
    source: request.source,
    contract: ids.resolver,
    wasm: code.resolver_wasm,
    salt: ids.resolverSalt,
    args: [
      "--factory",
      ids.factory,
      "--provider",
      request.provider,
      "--length",
      String(ROUND_LENGTH),
    ],
  });
  yield* verifyDeployment(release);

  yield* Console.error("Extending the shared code and instance lifetimes");

  const extended = yield* renewLifetimes(
    release,
    request.source,
    settings.archival.max_entry_ttl,
  );

  const capture = yield* liveCapture(ids.resolver, settings.limits);

  const manifest: Manifest = {
    ...release,
    mode: "price-btc",
    deployer,
    salt: request.salt,
    feeds: PINNED_FEEDS,
    dependencies: rehearsal.dependencies,
  };

  yield* publish(MANIFEST_NAME, `${JSON.stringify(manifest, null, 2)}\n`);

  return {
    manifest,
    limits: settings.limits,
    rehearsal: rehearsal.report,
    listing_fee_stroops: rehearsal.listing_fee_stroops,
    fee_cap_stroops: FEE_CAP_STROOPS,
    live_capture: capture,
    lifetimes: extended,
  };
});

const verify = Effect.fn("verify")(function* () {
  const manifest = yield* requiredManifest;
  const code = yield* builtCode;

  for (const field of [
    "factory_wasm",
    "resolver_wasm",
    "market_wasm",
  ] as const) {
    if (code[field] !== manifest[field]) {
      return yield* new ReleaseDrift({ field: `local build of ${field}` });
    }
  }

  if (!isDeepStrictEqual(manifest.feeds, PINNED_FEEDS)) {
    return yield* new ReleaseDrift({ field: "recorded feeds" });
  }

  yield* assertUsdc;

  const ids = yield* identities(
    manifest.deployer,
    manifest.provider,
    manifest.salt,
  );

  if (ids.factory !== manifest.factory || ids.resolver !== manifest.resolver) {
    return yield* new ReleaseDrift({ field: "deployer and salt" });
  }

  const settings = yield* networkSettings;
  const close = yield* gateFeeds;
  const rehearsal = yield* rehearse(ids, close, settings);

  if (!isDeepStrictEqual(rehearsal.dependencies, manifest.dependencies)) {
    return yield* new ReleaseDrift({ field: "feed contract code" });
  }

  yield* verifyDeployment(manifest);

  const current = yield* requireLifetimes(manifest);
  const capture = yield* liveCapture(manifest.resolver, settings.limits);

  return {
    manifest,
    limits: settings.limits,
    rehearsal: rehearsal.report,
    listing_fee_stroops: rehearsal.listing_fee_stroops,
    fee_cap_stroops: FEE_CAP_STROOPS,
    live_capture: capture,
    lifetimes: current,
  };
});

export const releaseBtc = Effect.fn("releaseBtc")(function* (
  request: BtcRequest,
) {
  if (request.mode === "create") return yield* create(request);

  if (request.mode === "verify") return yield* verify();

  const manifest = yield* requiredManifest;
  const settings = yield* networkSettings;

  const extended = yield* renewLifetimes(
    manifest,
    request.source,
    settings.archival.max_entry_ttl,
  );

  yield* verifyDeployment(manifest);

  return { manifest, lifetimes: extended };
});
