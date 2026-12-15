import { isDeepStrictEqual } from "node:util";

import { Effect, Predicate, Schema } from "effect";

import { TESTNET_PASSPHRASE } from "../house/identity.ts";
import { BTC_SEED, FEE_CAP_STROOPS, RELEASE_FEE_BPS } from "../house/terms.ts";
import {
  ContractId,
  TESTNET_USDC,
  TESTNET_USDC_ISSUER,
} from "../release-schema.ts";
import { FeedMismatch, LimitExceeded, RehearsalFailed } from "./errors.ts";
import {
  chainlinkRoundCall,
  GRID,
  PINNED_FEEDS,
  reflectorPriceCall,
} from "./feeds.ts";
import {
  accountKey,
  decodeInstanceWasm,
  instanceKey,
  ledgerState,
} from "./ledger.ts";
import { Rehearsal, type Usage } from "./rehearsal-service.ts";
import { TestnetRpc } from "./rpc.ts";
import type { Dependency } from "./schema.ts";
import { withinLimits, type NetworkSettings } from "./settings.ts";
import { simulate } from "./stellar.ts";

const BASE_RESERVE = 5_000_000;
const INCLUSION_FEE = 100;
const ENVELOPE_BYTES = 4096;
const SNAPSHOT_RETRIES = 2;

export interface Identities {
  readonly deployer: string;
  readonly provider: string;
  readonly factory: string;
  readonly resolver: string;
  readonly factorySalt: string;
  readonly resolverSalt: string;
}

const InstanceKey = Schema.Struct({
  contract_data: Schema.Struct({
    contract: Schema.String,
    key: Schema.Literal("ledger_key_contract_instance"),
  }),
});

const feedCalls = (close: number) => [
  { contract: PINNED_FEEDS.reflector, call: ["base"] },
  { contract: PINNED_FEEDS.reflector, call: ["decimals"] },
  { contract: PINNED_FEEDS.reflector, call: ["resolution"] },
  {
    contract: PINNED_FEEDS.reflector,
    call: reflectorPriceCall(close - GRID),
  },
  { contract: PINNED_FEEDS.reflector, call: reflectorPriceCall(close) },
  { contract: PINNED_FEEDS.redstone, call: ["read_price_data"] },
  { contract: PINNED_FEEDS.redstone, call: ["decimals"] },
  { contract: PINNED_FEEDS.chainlink, call: chainlinkRoundCall },
];

const feedKeys = Effect.fn("feedKeys")(function* (close: number) {
  const footprints = yield* Effect.forEach(feedCalls(close), (feed) =>
    simulate(feed.contract, feed.call),
  );

  return new Map(
    footprints
      .flatMap(({ footprint }) => [
        ...footprint.read_only,
        ...footprint.read_write,
      ])
      .map((key) => [JSON.stringify(key), key]),
  );
});

const snapshot = Effect.fn("snapshot")(function* (close: number) {
  const before = yield* feedKeys(close);

  const requested = [
    ...before.values(),
    instanceKey(TESTNET_USDC),
    accountKey(TESTNET_USDC_ISSUER),
  ];

  const state = yield* ledgerState(requested);
  const after = yield* feedKeys(close);

  if (!isDeepStrictEqual([...before.keys()], [...after.keys()])) {
    return yield* new RehearsalFailed({
      detail: "the feeds kept publishing while their state was read",
    });
  }

  return { requested, state };
});

const collect = Effect.fn("collect")(function* (close: number) {
  const { requested, state } = yield* snapshot(close).pipe(
    Effect.retry({
      times: SNAPSHOT_RETRIES,
      while: Predicate.isTagged("RehearsalFailed"),
    }),
  );

  const found = state.entries.flatMap((entry, index) =>
    entry.value === null
      ? []
      : [
          {
            key: requested[index] ?? null,
            entry: {
              key: entry.key,
              value: entry.value,
              live_until: entry.liveUntil,
            },
          },
        ],
  );

  const dependencies: Array<Dependency> = [];

  for (const { key, entry } of found) {
    if (!Schema.is(InstanceKey)(key)) continue;

    const contract = key.contract_data.contract;
    const wasm = yield* decodeInstanceWasm(entry.value);

    if (wasm !== null) {
      dependencies.push({
        contract: yield* Schema.decodeEffect(ContractId)(contract),
        wasm,
      });
    }
  }

  return {
    entries: found.map(({ entry }) => entry),
    dependencies: dependencies.toSorted((left, right) =>
      left.contract.localeCompare(right.contract),
    ),
  };
});

export const houseFee = (usage: Usage, settings: NetworkSettings) =>
  usage.fee_stroops +
  Math.ceil(
    (ENVELOPE_BYTES *
      (settings.rates.per_historical_1kb +
        settings.rates.per_transaction_size_1kb)) /
      1024,
  ) +
  INCLUSION_FEE;

export const rehearse = Effect.fn("rehearse")(function* (
  identities: Identities,
  close: number,
  settings: NetworkSettings,
) {
  const rpc = yield* TestnetRpc;
  const service = yield* Rehearsal;
  const collected = yield* collect(close);
  const latest = yield* rpc.latestLedger;

  const report = yield* service.run({
    ledger: {
      passphrase: TESTNET_PASSPHRASE,
      protocol_version: latest.protocolVersion,
      sequence: latest.sequence,
      timestamp: latest.closeTime,
      base_reserve: BASE_RESERVE,
      min_temporary_ttl: settings.archival.min_temporary_ttl,
      min_persistent_ttl: settings.archival.min_persistent_ttl,
      max_entry_ttl: settings.archival.max_entry_ttl,
    },
    entries: collected.entries,
    rates: settings.rates,
    release: {
      deployer: identities.deployer,
      factory_salt: identities.factorySalt,
      resolver_salt: identities.resolverSalt,
      provider: identities.provider,
      usdc_issuer: TESTNET_USDC_ISSUER,
      seed: String(BTC_SEED),
      fee_bps: RELEASE_FEE_BPS,
    },
    close,
  });

  if (
    report.factory !== identities.factory ||
    report.resolver !== identities.resolver
  ) {
    return yield* new RehearsalFailed({
      detail: "it derived other contract IDs than the network",
    });
  }

  if (!isDeepStrictEqual(report.pins, PINNED_FEEDS)) {
    return yield* new FeedMismatch({
      feed: "resolver",
      field: "the feed identities compiled into the Resolver",
    });
  }

  if (
    [...report.opening_checks, ...report.closing_checks].some((check) =>
      check.startsWith("Unavailable"),
    )
  ) {
    return yield* new RehearsalFailed({
      detail: "a check feed refused the read, so the worst path did not run",
    });
  }

  yield* withinLimits("capture", report.capture, settings.limits);
  yield* withinLimits("listing", report.listing, settings.limits);
  yield* withinLimits("resolution", report.resolution, settings.limits);

  const listingFee = houseFee(report.listing, settings);

  if (listingFee > FEE_CAP_STROOPS) {
    return yield* new LimitExceeded({
      path: "listing",
      resource: "stroops against the house fee cap",
      used: listingFee,
      limit: FEE_CAP_STROOPS,
    });
  }

  return {
    report,
    listing_fee_stroops: listingFee,
    dependencies: collected.dependencies,
  };
});
