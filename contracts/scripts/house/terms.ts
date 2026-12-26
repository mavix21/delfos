import { Schema } from "effect";

import {
  ContractId,
  Digest,
  SignerAlias,
  TESTNET_USDC,
} from "../release-schema.ts";
import { marketAddress, rulesHash, TESTNET_PASSPHRASE } from "./identity.ts";

export const ROUND_LENGTH = 300;
export const OPENING_WINDOW = 90;
export const RELEASE_FEE_BPS = 100;
export const BTC_SEED = 2_500_000_000n;
export const FEE_CAP_STROOPS = 3_000_000;
const QUESTION = "btc_higher_v1";

export const HouseAccount = Schema.String.check(
  Schema.isPattern(/^G[A-Z2-7]{55}$/),
).pipe(Schema.brand("HouseAccount"));

export type HouseAccount = typeof HouseAccount.Type;

export const Release = Schema.Struct({
  network: Schema.Literal("testnet"),
  factory: ContractId,
  resolver: ContractId,
  usdc: Schema.Literal(TESTNET_USDC),
  provider: HouseAccount,
  fee_bps: Schema.Literal(RELEASE_FEE_BPS),
  factory_wasm: Digest,
  resolver_wasm: Digest,
  market_wasm: Digest,
});

export type Release = typeof Release.Type;

const GridStart = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.makeFilter((start: number) => start % ROUND_LENGTH === 0),
);

export const ListingRequest = Schema.Struct({
  market: Schema.Literals(["btc", "event"]),
  release: Schema.NonEmptyString,
  journal: Schema.NonEmptyString,
  signer: SignerAlias,
  start: Schema.FiniteFromString.pipe(Schema.decodeTo(GridStart)),
});

export type ListingRequest = typeof ListingRequest.Type;

export const Listing = Schema.Struct({
  question: Schema.String,
  start: Schema.Int,
  cutoff: Schema.Int,
  resolver: Schema.String,
  provider: Schema.String,
  fee_bps: Schema.Int,
  rules_hash: Schema.String,
  amount: Schema.BigIntFromString,
});

export type Listing = typeof Listing.Type;

export interface Round {
  readonly start: number;
  readonly market: ContractId;
  readonly listing: Listing;
}

export const roundOf = (release: Release, start: number): Round => ({
  start,
  market: ContractId.make(
    marketAddress(TESTNET_PASSPHRASE, release.factory, BigInt(start)),
  ),
  listing: {
    question: QUESTION,
    start,
    cutoff: start + ROUND_LENGTH,
    resolver: release.resolver,
    provider: release.provider,
    fee_bps: release.fee_bps,
    rules_hash: rulesHash({
      resolver: release.resolver,
      provider: release.provider,
      start: BigInt(start),
      feeBps: release.fee_bps,
    }),
    amount: BTC_SEED,
  },
});
