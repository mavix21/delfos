import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { HouseAccount } from "../house/terms.ts";
import { ReleaseDirectory } from "../release-files.ts";
import { Digest, SignerAlias } from "../release-schema.ts";
import {
  DEPLOYER,
  emptyTestnet,
  fakeTestnet,
  HOUSE,
  LEDGER,
  type Testnet,
} from "./fake-testnet.ts";
import { accountKey } from "./ledger.ts";
import { RENEW_BELOW_LEDGERS } from "./lifetimes.ts";
import { releaseBtc } from "./release.ts";
import { Manifest, type BtcRequest, type CreateRequest } from "./schema.ts";

const SALT = Digest.make("ab".repeat(32));
const MANIFEST = "deployments/testnet-btc.json";
const SOURCE = SignerAlias.make("deployer");
const OTHER_HOUSE = HouseAccount.make(`G${"O".repeat(55)}`);

const SHARED_ENTRIES = [
  "Factory instance",
  "Factory code",
  "Resolver instance",
  "Resolver code",
  "Market code",
  "Market executable reference",
];

const create: CreateRequest = {
  mode: "create",
  source: SOURCE,
  provider: HouseAccount.make(HOUSE),
  salt: SALT,
};

const workspace = Effect.acquireRelease(
  Effect.promise(async () => {
    const root = await mkdtemp(join(tmpdir(), "delfos-btc-release-"));

    await mkdir(join(root, "dist"));

    for (const contract of ["factory", "resolver", "market"]) {
      await writeFile(join(root, "dist", `${contract}.wasm`), contract);
    }

    return root;
  }),
  (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
);

const attempt = (root: string, testnet: Testnet, request: BtcRequest) =>
  releaseBtc(request).pipe(
    Effect.provide(fakeTestnet(root, testnet)),
    Effect.provideService(ReleaseDirectory, root),
  );

const published = (root: string) =>
  Effect.promise(() =>
    readFile(join(root, MANIFEST), "utf8").catch(() => null),
  );

const refusals: ReadonlyArray<{
  readonly name: string;
  readonly arrange: (testnet: Testnet) => void;
  readonly tag: string;
}> = [
  {
    name: "a feed publishes another shape",
    arrange: (testnet) => {
      testnet.drifted = true;
    },
    tag: "FeedMismatch",
  },
  {
    name: "a path exceeds the ledger limits",
    arrange: (testnet) => {
      testnet.instructions = 500_000_000;
    },
    tag: "LimitExceeded",
  },
  {
    name: "the listing fee is above the house cap",
    arrange: (testnet) => {
      testnet.listingFee = 3_100_000;
    },
    tag: "LimitExceeded",
  },
];

describe("BTC testnet release", () => {
  it.effect("deploys in order, extends every shared entry and reruns", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const testnet = emptyTestnet();

      testnet.publishing = true;

      const report = yield* attempt(root, testnet, create);

      assert.deepStrictEqual(
        report.lifetimes.map(({ name }) => name),
        SHARED_ENTRIES,
      );

      for (const { remaining } of report.lifetimes) {
        assert.isAbove(remaining, RENEW_BELOW_LEDGERS);
      }

      const manifest = (yield* published(root)) ?? "";

      const release = yield* Schema.decodeEffect(
        Schema.fromJsonString(Manifest),
      )(manifest);

      assert.strictEqual(release.provider, HOUSE);
      assert.strictEqual(release.deployer, DEPLOYER);
      assert.deepStrictEqual(
        testnet.sent.filter((sent) => sent.startsWith("deploy")),
        ["deploy factory", "deploy resolver"],
      );

      const sent = [...testnet.sent];

      yield* attempt(root, testnet, create);
      yield* attempt(root, testnet, { mode: "verify" });

      assert.deepStrictEqual(testnet.sent, sent);
      assert.strictEqual(yield* published(root), manifest);

      const edited = manifest.replace(
        release.feeds.chainlink,
        release.feeds.redstone,
      );

      yield* Effect.promise(() => writeFile(join(root, MANIFEST), edited));

      const failure = yield* attempt(root, testnet, { mode: "verify" }).pipe(
        Effect.flip,
      );

      assert.strictEqual(failure._tag, "ReleaseDrift");
    }),
  );

  it.effect("finishes a release interrupted between the two deployments", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const testnet = emptyTestnet();

      testnet.interrupted = "deploy resolver";

      const failure = yield* attempt(root, testnet, create).pipe(Effect.flip);

      assert.strictEqual(failure._tag, "DeployUnconfirmed");
      assert.isNull(yield* published(root));

      testnet.interrupted = null;
      testnet.ledger.set(JSON.stringify(accountKey(OTHER_HOUSE)), {
        value: {},
        liveUntil: LEDGER + RENEW_BELOW_LEDGERS,
      });

      const mismatch = yield* attempt(root, testnet, {
        ...create,
        provider: OTHER_HOUSE,
      }).pipe(Effect.flip);

      assert.strictEqual(mismatch._tag, "ReleaseDrift");

      yield* attempt(root, testnet, create);

      assert.deepStrictEqual(
        testnet.sent.filter((sent) => sent.startsWith("deploy")),
        ["deploy factory", "deploy resolver"],
      );
    }),
  );

  it.effect.each(refusals)("sends nothing when $name", ({ arrange, tag }) =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const testnet = emptyTestnet();

      arrange(testnet);

      const failure = yield* attempt(root, testnet, create).pipe(Effect.flip);

      assert.strictEqual(failure._tag, tag);
      assert.deepStrictEqual(testnet.sent, []);
    }),
  );

  it.effect("keeps the manifest of a release that markets depend on", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const testnet = emptyTestnet();

      yield* attempt(root, testnet, create);

      const manifest = yield* published(root);
      const sent = [...testnet.sent];

      const failure = yield* attempt(root, testnet, {
        ...create,
        salt: Digest.make("cd".repeat(32)),
      }).pipe(Effect.flip);

      assert.strictEqual(failure._tag, "ReleaseConflict");
      assert.deepStrictEqual(testnet.sent, sent);
      assert.strictEqual(yield* published(root), manifest);
    }),
  );

  it.effect("restores and extends archived entries without the feeds", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const testnet = emptyTestnet();

      yield* attempt(root, testnet, create);

      for (const entry of testnet.ledger.values()) {
        entry.liveUntil = LEDGER - 1;
      }

      testnet.drifted = true;

      const renewed = yield* attempt(root, testnet, {
        mode: "renew",
        source: SOURCE,
      });

      assert.deepStrictEqual(
        renewed.lifetimes.map(({ name }) => name),
        SHARED_ENTRIES,
      );

      for (const { remaining } of renewed.lifetimes) {
        assert.isAbove(remaining, RENEW_BELOW_LEDGERS);
      }
    }),
  );
});
