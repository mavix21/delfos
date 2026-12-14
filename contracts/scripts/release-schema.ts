import { Schema } from "effect";

export const TESTNET_USDC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const TESTNET_USDC_ASSET =
  "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const TESTNET_FLAGS = [
  "--rpc-url",
  "https://soroban-testnet.stellar.org",
  "--network-passphrase",
  "Test SDF Network ; September 2015",
];

export const ContractId = Schema.String.check(
  Schema.isPattern(/^C[A-Z2-7]{55}$/),
);

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

const Cutoff = Schema.Int.check(Schema.isGreaterThan(0));

export const ReleaseRequest = Schema.Struct({
  mode: Schema.Literals(["create", "verify"]),
  source: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,32}$/)),
  rules: Schema.NonEmptyString,
  cutoff: Schema.FiniteFromString.pipe(Schema.decodeTo(Cutoff)),
  salt: Digest,
});

export type ReleaseRequest = typeof ReleaseRequest.Type;

export const FixtureRules = Schema.fromJsonString(
  Schema.Struct({
    mode: Schema.Literal("void-only"),
    cutoff: Cutoff,
    resolution: Schema.Literal("Void"),
    description: Schema.optionalKey(Schema.String),
  }),
);

export const MarketConfig = Schema.fromJsonString(
  Schema.Struct({
    rules_hash: Digest,
    cutoff: Cutoff,
    resolver: Schema.NullOr(ContractId),
    usdc: ContractId,
  }),
);

export const Manifest = Schema.Struct({
  network: Schema.Literal("testnet"),
  market: ContractId,
  usdc: ContractId,
  resolver: Schema.Null,
  wasm_sha256: Digest,
  rules_hash: Digest,
  cutoff: Cutoff,
  mode: Schema.Literal("void-only"),
});

export type Manifest = typeof Manifest.Type;
