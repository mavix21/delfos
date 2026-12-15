import { isDeepStrictEqual } from "node:util";

import { Effect, Schema } from "effect";

import { HouseChain } from "../house/chain.ts";
import {
  ReleaseDrift,
  verifyFactory,
  verifyRelease,
} from "../house/listing.ts";
import { HouseAccount, ROUND_LENGTH, type Release } from "../house/terms.ts";
import { sha256 } from "../release-files.ts";
import {
  ContractId,
  TESTNET_FLAGS,
  type Digest,
  type SignerAlias,
} from "../release-schema.ts";
import { DeployUnconfirmed } from "./errors.ts";
import { PINNED_FEEDS } from "./feeds.ts";
import { codeExists, executableRef, instanceWasm } from "./ledger.ts";
import { MARKET_CODE_TAG } from "./lifetimes.ts";
import { READER, read, run } from "./stellar.ts";

const RESOLVER_RULES = {
  grid: 300,
  lookback: 300,
  band_bps: 150,
  opening_window: 90,
  capture_grace: 900,
};

export const deriveSalt = (label: string, salt: string) =>
  sha256(new TextEncoder().encode(`delfos:btc:${label}:${salt}`));

export const publicKey = Effect.fn("publicKey")(function* (
  source: SignerAlias,
) {
  const output = yield* run(["keys", "public-key", source]);

  return yield* Schema.decodeEffect(HouseAccount)(output);
});

export const contractId = Effect.fn("contractId")(function* (
  deployer: string,
  salt: Digest,
) {
  const output = yield* run([
    "contract",
    "id",
    "wasm",
    "--source-account",
    deployer,
    "--salt",
    salt,
    ...TESTNET_FLAGS,
  ]);

  return yield* Schema.decodeEffect(ContractId)(output);
});

export const ensureCode = Effect.fn("ensureCode")(function* (
  source: SignerAlias,
  contract: string,
  hash: Digest,
) {
  if (yield* codeExists(hash)) return;

  const uploaded = yield* run([
    "contract",
    "upload",
    "--wasm",
    `dist/${contract}.wasm`,
    "--optimize=false",
    "--source-account",
    source,
    ...TESTNET_FLAGS,
  ]);

  if (uploaded !== hash) {
    return yield* new ReleaseDrift({ field: `uploaded ${contract} code` });
  }
});

interface Creation {
  readonly source: SignerAlias;
  readonly contract: ContractId;
  readonly wasm: Digest;
  readonly salt: Digest;
  readonly args: ReadonlyArray<string>;
}

export const ensureContract = Effect.fn("ensureContract")(function* (
  creation: Creation,
) {
  const { source, contract, wasm, salt, args } = creation;
  const current = yield* instanceWasm(contract);

  if (current.deployed) {
    if (current.wasm !== wasm) {
      return yield* new ReleaseDrift({ field: `code of ${contract}` });
    }

    return;
  }

  const created = yield* run([
    "contract",
    "deploy",
    "--wasm-hash",
    wasm,
    "--salt",
    salt,
    "--source-account",
    source,
    ...TESTNET_FLAGS,
    "--",
    ...args,
  ]).pipe(
    Effect.mapError(
      (error) => new DeployUnconfirmed({ contract, detail: error.message }),
    ),
  );

  if (created !== contract) {
    return yield* new DeployUnconfirmed({ contract, detail: created });
  }
});

const ResolverConfig = Schema.Struct({
  factory: Schema.String,
  provider: Schema.String,
  length: Schema.Int,
  reflector: Schema.String,
  redstone: Schema.String,
  chainlink: Schema.String,
  chainlink_feed: Schema.String,
  reflector_decimals: Schema.Int,
  redstone_decimals: Schema.Int,
  chainlink_decimals: Schema.Int,
  grid: Schema.Int,
  lookback: Schema.Int,
  band_bps: Schema.Int,
  opening_window: Schema.Int,
  capture_grace: Schema.Int,
});

export const verifyDeployedFactory = (release: Release) =>
  verifyFactory(release).pipe(Effect.provide(HouseChain.cli(READER)));

export const verifyDeployment = Effect.fn("verifyDeployment")(function* (
  release: Release,
) {
  yield* verifyRelease(release).pipe(Effect.provide(HouseChain.cli(READER)));

  if (
    (yield* executableRef(release.factory, MARKET_CODE_TAG)) !==
    release.market_wasm
  ) {
    return yield* new ReleaseDrift({ field: "Market code reference" });
  }

  const config = yield* read(release.resolver, ResolverConfig, ["config"]);

  if (
    !isDeepStrictEqual(config, {
      factory: release.factory,
      provider: release.provider,
      length: ROUND_LENGTH,
      ...PINNED_FEEDS,
      ...RESOLVER_RULES,
    })
  ) {
    return yield* new ReleaseDrift({ field: "Resolver rules and feeds" });
  }
});
