import { Schema } from "effect";

import { HouseAccount, Release } from "../house/terms.ts";
import { ContractId, Digest, SignerAlias } from "../release-schema.ts";

export const MANIFEST_NAME = "testnet-btc.json";

export const ResolverPins = Schema.Struct({
  reflector: ContractId,
  redstone: ContractId,
  chainlink: ContractId,
  chainlink_feed: Digest,
  reflector_decimals: Schema.Int,
  redstone_decimals: Schema.Int,
  chainlink_decimals: Schema.Int,
});

export type ResolverPins = typeof ResolverPins.Type;

export const Dependency = Schema.Struct({ contract: ContractId, wasm: Digest });

export type Dependency = typeof Dependency.Type;

export const Manifest = Schema.Struct({
  ...Release.fields,
  mode: Schema.Literal("price-btc"),
  deployer: HouseAccount,
  salt: Digest,
  feeds: ResolverPins,
  dependencies: Schema.Array(Dependency),
});

export type Manifest = typeof Manifest.Type;

export const BtcRequest = Schema.Union([
  Schema.Struct({
    mode: Schema.Literal("create"),
    source: SignerAlias,
    provider: HouseAccount,
    salt: Digest,
  }),
  Schema.Struct({ mode: Schema.Literal("verify") }),
  Schema.Struct({ mode: Schema.Literal("renew"), source: SignerAlias }),
]);

export type BtcRequest = typeof BtcRequest.Type;

export type CreateRequest = Extract<BtcRequest, { readonly mode: "create" }>;
