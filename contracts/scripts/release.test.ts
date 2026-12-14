import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import {
  fakeStellar,
  PINNED_USDC,
  type Chain,
  type Conditions,
  type Instance,
} from "./release-fake-chain.ts";
import { ReleaseDirectory } from "./release-files.ts";
import { parseRequest } from "./release-request.ts";
import { release } from "./release.ts";

const CUTOFF = 1_800_000_000;
const SALT = "ab".repeat(32);
const PROVIDER = `G${"A".repeat(55)}`;
const FEE_BPS = 100;
const WASM = "release wasm";
const RULES = `{"mode":"void-only","cutoff":${CUTOFF},"resolution":"Void"}\n`;
const PUBLISHED = "the previously published manifest\n";

const digest = (contents: string) =>
  createHash("sha256").update(contents).digest("hex");

interface MarketReply {
  readonly cutoff: number;
  readonly resolver: string | null;
  readonly rules_hash: string;
  readonly usdc: string;
  readonly provider: string;
  readonly fee_bps: number;
}

const workspace = Effect.acquireRelease(
  Effect.promise(async () => {
    const root = await mkdtemp(join(tmpdir(), "delfos-release-test-"));

    await mkdir(join(root, "dist"));
    await mkdir(join(root, "deployments"));
    await writeFile(join(root, "dist", "market.wasm"), WASM);
    await writeFile(join(root, "rules.json"), RULES);
    await writeFile(join(root, "deployments", "testnet.json"), PUBLISHED);

    return root;
  }),
  (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
);

const read = (root: string, path: string) =>
  Effect.promise(() => readFile(join(root, path), "utf8"));

const argumentsFor = (mode: string) => [
  "--mode",
  mode,
  "--source",
  "deployer",
  "--rules",
  "rules.json",
  "--cutoff",
  String(CUTOFF),
  "--salt",
  SALT,
  "--provider",
  PROVIDER,
  "--fee-bps",
  String(FEE_BPS),
];

const without = (flag: string) => {
  const args = argumentsFor("create");
  const at = args.indexOf(flag);

  return [...args.slice(0, at), ...args.slice(at + 2)];
};

const attempt = (
  root: string,
  chain: Chain,
  mode: string,
  conditions?: Conditions,
) =>
  parseRequest(argumentsFor(mode)).pipe(
    Effect.flatMap(release),
    Effect.provide(fakeStellar(root, chain, conditions)),
    Effect.provideService(ReleaseDirectory, root),
  );

const failureOf = (
  root: string,
  chain: Chain,
  mode: string,
  conditions?: Conditions,
) =>
  attempt(root, chain, mode, conditions).pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

const onlyInstance = (chain: Chain) => [...chain][0] ?? ["", undefined];

describe("testnet release", () => {
  it.effect("publishes a new deployment and verifies it without another", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const chain: Chain = new Map();
      const created = yield* attempt(root, chain, "create");
      const [market] = onlyInstance(chain);

      assert.deepStrictEqual(JSON.parse(created), {
        network: "testnet",
        market,
        usdc: PINNED_USDC,
        provider: PROVIDER,
        fee_bps: FEE_BPS,
        resolver: null,
        wasm_sha256: digest(WASM),
        rules_hash: digest(RULES),
        cutoff: CUTOFF,
        mode: "void-only",
      });
      assert.strictEqual(
        yield* read(root, "deployments/testnet.json"),
        created,
      );
      assert.strictEqual(
        yield* read(root, `deployments/rules-${digest(RULES)}.json`),
        RULES,
      );

      yield* TestClock.setTime((CUTOFF + 1) * 1000);

      assert.strictEqual(yield* attempt(root, chain, "verify"), created);
      assert.strictEqual(chain.size, 1);
    }),
  );

  it.effect("recovers an unconfirmed creation by verifying the same ID", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const chain: Chain = new Map();

      assert.strictEqual(
        yield* failureOf(root, chain, "create", { interrupted: true }),
        "DeploymentUnconfirmed",
      );
      assert.strictEqual(
        yield* read(root, "deployments/testnet.json"),
        PUBLISHED,
      );

      const verified = yield* attempt(root, chain, "verify");

      assert.strictEqual(JSON.parse(verified).market, onlyInstance(chain)[0]);
    }),
  );

  it.effect("never treats a failed read as a free ID", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const chain: Chain = new Map();

      assert.strictEqual(
        yield* failureOf(root, chain, "verify"),
        "DeploymentUnreadable",
      );
      assert.strictEqual(chain.size, 0);
    }),
  );

  const config = {
    cutoff: CUTOFF,
    resolver: null,
    rules_hash: digest(RULES),
    usdc: PINNED_USDC,
    provider: PROVIDER,
    fee_bps: FEE_BPS,
  };

  const matching = { wasm: WASM, config: JSON.stringify(config) };

  const configured = (change: Partial<MarketReply>) => ({
    wasm: WASM,
    config: JSON.stringify({ ...config, ...change }),
  });

  const conflicts: ReadonlyArray<[string, Instance, string]> = [
    ["other code", { ...matching, wasm: "other" }, "DeploymentMismatch"],
    ["a contract without config()", { wasm: "other" }, "DeploymentMismatch"],
    ["other cutoff", configured({ cutoff: 1 }), "DeploymentMismatch"],
    [
      "other rules",
      configured({ rules_hash: "0".repeat(64) }),
      "DeploymentMismatch",
    ],
    ["a resolver", configured({ resolver: PINNED_USDC }), "DeploymentMismatch"],
    [
      "other asset",
      configured({ usdc: `C${"A".repeat(55)}` }),
      "DeploymentMismatch",
    ],
    [
      "another provider",
      configured({ provider: `G${"B".repeat(55)}` }),
      "DeploymentMismatch",
    ],
    ["another fee", configured({ fee_bps: 0 }), "DeploymentMismatch"],
    ["a malformed reply", { wasm: WASM, config: "{}" }, "DeploymentUnreadable"],
  ];

  it.effect.each(conflicts)(
    "keeps the published manifest when the ID holds %s",
    ([, instance, failure]) =>
      Effect.gen(function* () {
        const root = yield* workspace;
        const chain: Chain = new Map();

        yield* attempt(root, chain, "create");

        const [market] = onlyInstance(chain);

        chain.set(market, instance);
        yield* Effect.promise(() =>
          writeFile(join(root, "deployments", "testnet.json"), PUBLISHED),
        );

        assert.strictEqual(yield* failureOf(root, chain, "verify"), failure);
        assert.strictEqual(
          yield* failureOf(root, chain, "create"),
          "DeploymentUnconfirmed",
        );
        assert.strictEqual(
          yield* read(root, "deployments/testnet.json"),
          PUBLISHED,
        );
        assert.strictEqual(chain.get(market), instance);
      }),
  );

  const stopped: ReadonlyArray<[string, Conditions, number, string]> = [
    ["another network", { usdc: `C${"B".repeat(55)}` }, 0, "NetworkMismatch"],
    ["another CLI", { version: "23.1.4" }, 0, "StellarCliVersionError"],
    ["a passed cutoff", {}, CUTOFF, "CutoffPassed"],
  ];

  it.effect.each(stopped)(
    "stops before creating anything on %s",
    ([, conditions, now, failure]) =>
      Effect.gen(function* () {
        const root = yield* workspace;
        const chain: Chain = new Map();

        yield* TestClock.setTime(now * 1000);

        assert.strictEqual(
          yield* failureOf(root, chain, "create", conditions),
          failure,
        );
        assert.strictEqual(chain.size, 0);
      }),
  );

  const rules: ReadonlyArray<[string, string]> = [
    ["another cutoff", RULES.replace(String(CUTOFF), String(CUTOFF + 1))],
    ["a chosen winner", RULES.replace('"Void"', '"Yes"')],
    ["unknown terms", RULES.replace("{", '{"fee":1,')],
  ];

  it.effect.each(rules)("rejects rules with %s", ([, contents]) =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const chain: Chain = new Map();

      yield* Effect.promise(() =>
        writeFile(join(root, "rules.json"), contents),
      );

      assert.strictEqual(
        yield* failureOf(root, chain, "create"),
        "InvalidRules",
      );
      assert.strictEqual(chain.size, 0);
    }),
  );

  const requests: ReadonlyArray<[string, ReadonlyArray<string>]> = [
    ["a network override", [...argumentsFor("create"), "--rpc-url", "x"]],
    [
      "a secret key as signer",
      [...argumentsFor("create"), "--source", `S${"A".repeat(55)}`],
    ],
    [
      "a signer that reads as a flag",
      [...argumentsFor("create"), "--source=-h"],
    ],
    ["a short salt", [...argumentsFor("create"), "--salt", "ab"]],
    ["an unknown mode", argumentsFor("replace")],
    ["no provider", without("--provider")],
    ["no fee", without("--fee-bps")],
    ...[
      `S${"A".repeat(55)}`,
      "house",
      PINNED_USDC,
      "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    ].map((provider): [string, ReadonlyArray<string>] => [
      `the provider ${provider}`,
      [...argumentsFor("create"), "--provider", provider],
    ]),
    ...["", "501", "1.5", "1e2", "-1"].map(
      (fee): [string, ReadonlyArray<string>] => [
        `the fee "${fee}"`,
        [...argumentsFor("create"), `--fee-bps=${fee}`],
      ],
    ),
  ];

  it.effect.each(["0", "500"])("accepts a fee of %s", (fee) =>
    Effect.gen(function* () {
      const request = yield* parseRequest([
        ...argumentsFor("create"),
        "--fee-bps",
        fee,
      ]);

      assert.strictEqual(request.fee_bps, Number(fee));
    }),
  );

  it.effect("refuses to make the market its own provider", () =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const published: Chain = new Map();

      yield* attempt(root, published, "create");

      const [market] = onlyInstance(published);
      const chain: Chain = new Map();

      const request = yield* parseRequest([
        ...argumentsFor("create"),
        "--provider",
        market,
      ]);

      const failure = yield* release(request).pipe(
        Effect.provide(fakeStellar(root, chain)),
        Effect.provideService(ReleaseDirectory, root),
        Effect.flip,
      );

      assert.strictEqual(failure._tag, "InvalidRequest");
      assert.strictEqual(chain.size, 0);
    }),
  );

  it.effect.each(requests)("rejects %s", ([, args]) =>
    Effect.gen(function* () {
      const failure = yield* parseRequest(args).pipe(Effect.flip);

      assert.strictEqual(failure._tag, "InvalidRequest");
    }),
  );
});
