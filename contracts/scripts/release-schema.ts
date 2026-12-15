import { Schema } from "effect";

export const TESTNET_USDC_ISSUER =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const TESTNET_USDC_ASSET = `USDC:${TESTNET_USDC_ISSUER}`;

export const TESTNET_FLAGS = [
  "--rpc-url",
  "https://soroban-testnet.stellar.org",
  "--network-passphrase",
  "Test SDF Network ; September 2015",
];

export const ContractId = Schema.String.check(
  Schema.isPattern(/^C[A-Z2-7]{55}$/),
).pipe(Schema.brand("ContractId"));

export type ContractId = typeof ContractId.Type;

export const Digest = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/),
).pipe(Schema.brand("Digest"));

export type Digest = typeof Digest.Type;

export const TESTNET_USDC = ContractId.make(
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
);

export const SignerAlias = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,31}$/),
).pipe(Schema.brand("SignerAlias"));

export type SignerAlias = typeof SignerAlias.Type;

const CUSTODY_ADDRESSES = new Set<string>([TESTNET_USDC, TESTNET_USDC_ISSUER]);

export const ProviderAddress = Schema.String.check(
  Schema.isPattern(/^[CG][A-Z2-7]{55}$/),
  Schema.makeFilter((address: string) => !CUSTODY_ADDRESSES.has(address)),
).pipe(Schema.brand("ProviderAddress"));

export type ProviderAddress = typeof ProviderAddress.Type;

const Cutoff = Schema.Int.check(Schema.isGreaterThan(0));

const FeeBps = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }));

const FeeBpsArgument = Schema.String.check(
  Schema.isPattern(/^[0-9]{1,3}$/),
).pipe(Schema.decodeTo(Schema.FiniteFromString.pipe(Schema.decodeTo(FeeBps))));

export const ReleaseRequest = Schema.Struct({
  mode: Schema.Literals(["create", "verify"]),
  source: SignerAlias,
  rules: Schema.NonEmptyString,
  cutoff: Schema.FiniteFromString.pipe(Schema.decodeTo(Cutoff)),
  salt: Digest,
  provider: ProviderAddress,
  fee_bps: FeeBpsArgument,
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
    provider: ProviderAddress,
    fee_bps: FeeBps,
  }),
);

export const Manifest = Schema.Struct({
  network: Schema.Literal("testnet"),
  market: ContractId,
  usdc: ContractId,
  provider: ProviderAddress,
  fee_bps: FeeBps,
  resolver: Schema.Null,
  wasm_sha256: Digest,
  rules_hash: Digest,
  cutoff: Cutoff,
  mode: Schema.Literal("void-only"),
});

export type Manifest = typeof Manifest.Type;
