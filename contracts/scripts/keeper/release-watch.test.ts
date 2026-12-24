import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import {
  DEPLOYER,
  emptyTestnet,
  fakeTestnet,
  FEED_WASM,
  HOUSE,
  LEDGER,
  type Testnet,
} from "../btc/fake-testnet.ts";
import { PINNED_FEEDS } from "../btc/feeds.ts";
import { codeKey, executableRefKey, instanceKey } from "../btc/ledger.ts";
import { MARKET_CODE_TAG, RENEW_BELOW_LEDGERS } from "../btc/lifetimes.ts";
import type { Manifest } from "../btc/schema.ts";
import { HouseAccount } from "../house/terms.ts";
import { ContractId, Digest, TESTNET_USDC } from "../release-schema.ts";
import { ReleaseWatch } from "./release-watch.ts";

const MANIFEST: Manifest = {
  network: "testnet",
  mode: "price-btc",
  factory: ContractId.make(`C${"F".repeat(55)}`),
  resolver: ContractId.make(`C${"R".repeat(55)}`),
  usdc: TESTNET_USDC,
  provider: HouseAccount.make(HOUSE),
  deployer: HouseAccount.make(DEPLOYER),
  fee_bps: 100,
  factory_wasm: Digest.make("aa".repeat(32)),
  resolver_wasm: Digest.make("bb".repeat(32)),
  market_wasm: Digest.make("cc".repeat(32)),
  salt: Digest.make("dd".repeat(32)),
  feeds: PINNED_FEEDS,
  dependencies: [
    { contract: PINNED_FEEDS.redstone, wasm: Digest.make(FEED_WASM) },
  ],
};

const REMAINING = RENEW_BELOW_LEDGERS + 1;

const released = (marketCodeRemaining = REMAINING) => {
  const testnet = emptyTestnet();

  for (const key of [
    instanceKey(MANIFEST.factory),
    instanceKey(MANIFEST.resolver),
    codeKey(MANIFEST.factory_wasm),
    codeKey(MANIFEST.resolver_wasm),
    executableRefKey(MANIFEST.factory, MARKET_CODE_TAG),
  ]) {
    testnet.ledger.set(JSON.stringify(key), {
      value: {},
      liveUntil: LEDGER + REMAINING,
    });
  }

  testnet.ledger.set(JSON.stringify(codeKey(MANIFEST.market_wasm)), {
    value: {},
    liveUntil: LEDGER + marketCodeRemaining,
  });

  return testnet;
};

const inspect = (testnet: Testnet, manifest: Manifest) =>
  Effect.gen(function* () {
    const { feed_problem, ...health } = yield* (yield* ReleaseWatch).inspect;

    return { ...health, isCompatible: feed_problem === null };
  }).pipe(
    Effect.provide(
      ReleaseWatch.testnet(manifest).pipe(
        Layer.provide(fakeTestnet("", testnet)),
      ),
    ),
  );

const healthy = { isCompatible: true, changed_feeds: [], renew: [] };

const observations = [
  { name: "a healthy release", testnet: released(), health: healthy },
  {
    name: "a feed that changed its interface",
    testnet: { ...released(), drifted: true },
    health: { ...healthy, isCompatible: false },
  },
  {
    name: "a feed upgraded behind the same interface",
    testnet: released(),
    dependencies: [
      { contract: PINNED_FEEDS.redstone, wasm: Digest.make("ee".repeat(32)) },
    ],
    health: { ...healthy, changed_feeds: [PINNED_FEEDS.redstone] },
  },
  {
    name: "shared code close to being archived",
    testnet: released(10),
    health: { ...healthy, renew: [{ name: "Market code", remaining: 10 }] },
  },
];

it.effect.each(observations)(
  "observes $name",
  ({ testnet, dependencies = MANIFEST.dependencies, health }) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* inspect(testnet, { ...MANIFEST, dependencies }),
        health,
      );
    }),
);
