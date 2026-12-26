import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { ReleaseDirectory } from "../release-files.ts";
import {
  ContractId,
  Digest,
  TESTNET_USDC,
  SignerAlias,
} from "../release-schema.ts";
import {
  AGREEING,
  fakeHouseChain,
  ledgerFor,
  Signed,
  type Ledger,
} from "./fake-chain.ts";
import { Attempts } from "./journal.ts";
import { listRound, ListingOutcome } from "./listing.ts";
import {
  BTC_SEED,
  FEE_CAP_STROOPS,
  HouseAccount,
  OPENING_WINDOW,
  roundOf,
  type ListingRequest,
  type Release,
} from "./terms.ts";

const START = 1_800_000_000;

const RELEASE: Release = {
  network: "testnet",
  factory: ContractId.make(
    "CBU3SSEHZVGZDQDQDMVI3JFBSGAOHPUY3SQTW6ROLDPC2LYSRV562VZF",
  ),
  resolver: ContractId.make(
    "CCB5NJ32SJYUFHHEZUMJSJECPLWJ3LPIVSDKYGC67BOGY3TY2LCELHL6",
  ),
  usdc: TESTNET_USDC,
  provider: HouseAccount.make(
    "GAV4FAALGMLOACJAT76XK7NLDHGPBLUEXR5OSBSU4HUBOEWSOD3FH6AH",
  ),
  fee_bps: 100,
  factory_wasm: Digest.make("aa".repeat(32)),
  resolver_wasm: Digest.make("bb".repeat(32)),
  market_wasm: Digest.make("cc".repeat(32)),
};

const ROUND = roundOf(RELEASE, START);

const REQUEST: ListingRequest = {
  market: "btc",
  release: "release.json",
  journal: "attempts",
  signer: SignerAlias.make("house"),
  start: START,
};

const funded = (release = RELEASE): Ledger => ({
  ...ledgerFor(release),
  now: START + 5,
  fixings: new Map([[START, { ...AGREEING, visibleFrom: START }]]),
  balance: BTC_SEED,
});

const workspace = Effect.acquireRelease(
  Effect.promise(async () => {
    const root = await mkdtemp(join(tmpdir(), "delfos-house-test-"));

    await writeFile(join(root, "release.json"), JSON.stringify(RELEASE));

    return root;
  }),
  (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
);

const house = (root: string, ledger: Ledger, release = RELEASE) =>
  Layer.mergeAll(
    fakeHouseChain(release, ledger),
    Attempts.directory(join(root, REQUEST.journal)),
  );

const advanceToNextPoll = TestClock.testClockWith((clock) =>
  Effect.suspend(() => {
    const [next] = clock.stateUnsafe().sleeps;

    return next ? clock.setTime(next[0]) : Effect.yieldNow;
  }),
);

const run = (
  root: string,
  ledger: Ledger,
  request: ListingRequest = REQUEST,
  release = RELEASE,
) =>
  listRound(request).pipe(
    Effect.provide(house(root, ledger, release)),
    Effect.provideService(ReleaseDirectory, root),
    Effect.raceFirst(Effect.forever(advanceToNextPoll)),
  );

const journal = (root: string, ledger: Ledger) =>
  Effect.gen(function* () {
    return yield* (yield* Attempts).read(START, RELEASE.factory);
  }).pipe(Effect.provide(house(root, ledger)));

describe("house listing", () => {
  it.effect(
    "lists a round once its opening is recorded, bounded to the opening window",
    () =>
      Effect.gen(function* () {
        const root = yield* workspace;

        const ledger = {
          ...funded(),
          fixings: new Map([[START, { ...AGREEING, visibleFrom: START + 15 }]]),
        };

        const outcome = yield* run(root, ledger);
        const attempt = yield* journal(root, ledger);

        assert.deepStrictEqual(
          outcome,
          ListingOutcome.Listed({
            market: ROUND.market,
            transaction: attempt?.transaction ?? "",
          }),
        );
        assert.strictEqual(ledger.balance, 0n);
        assert.deepStrictEqual(
          Schema.decodeUnknownSync(Schema.fromJsonString(Signed))(
            attempt?.xdr ?? "",
          ).tx.tx.cond,
          { time: { min_time: String(START), max_time: String(START + 89) } },
        );
      }),
  );

  const declined: ReadonlyArray<{
    readonly name: string;
    readonly ledger: (ledger: Ledger) => Ledger;
    readonly request?: ListingRequest;
    readonly outcome: ListingOutcome | string;
  }> = [
    {
      name: "a Resolver reached through a reference to the approved code",
      ledger: (ledger) => ({
        ...ledger,
        code: new Map([...ledger.code, [RELEASE.resolver, null]]),
      }),
      outcome: "ReleaseDrift",
    },
    {
      name: "a transfer redirected away from the Market",
      ledger: (ledger) => ({ ...ledger, redirect: RELEASE.resolver }),
      outcome: "EnvelopeRejected",
    },
    {
      name: "a fee above the house cap",
      ledger: (ledger) => ({ ...ledger, fee: FEE_CAP_STROOPS + 1 }),
      outcome: "EnvelopeRejected",
    },
    {
      name: "a divergent opening just before the window closes",
      ledger: (ledger) => ({
        ...ledger,
        now: START + OPENING_WINDOW - 1,
        fixings: new Map([
          [START, { ...AGREEING, redstone: "Divergent", visibleFrom: START }],
        ]),
      }),
      outcome: ListingOutcome.Skipped({ reason: "divergent_opening" }),
    },
    {
      name: "an opening still missing when the window closes",
      ledger: (ledger) => ({ ...ledger, fixings: new Map() }),
      outcome: ListingOutcome.Skipped({ reason: "no_opening" }),
    },
    {
      name: "a provider short of the seed",
      ledger: (ledger) => ({ ...ledger, balance: BTC_SEED - 1n }),
      outcome: ListingOutcome.Skipped({ reason: "unfunded" }),
    },
    {
      name: "a closed opening window",
      ledger: (ledger) => ({ ...ledger, now: START + 90 }),
      outcome: ListingOutcome.Skipped({ reason: "window_closed" }),
    },
    {
      name: "a simulation that fails, such as a refused restoration",
      ledger: (ledger) => ({ ...ledger, simulation: "fails" }),
      outcome: "ChainUnavailable",
    },
    {
      name: "an event market",
      ledger: (ledger) => ledger,
      request: { ...REQUEST, market: "event" },
      outcome: "EventMarketsUnsupported",
    },
  ];

  it.effect.each(declined)("declines before signing: $name", (scenario) =>
    Effect.gen(function* () {
      const root = yield* workspace;
      const ledger = scenario.ledger(funded());
      const balance = ledger.balance;

      const result = yield* run(root, ledger, scenario.request).pipe(
        Effect.catch((error) => Effect.succeed(error._tag)),
      );

      assert.deepStrictEqual(result, scenario.outcome);
      assert.strictEqual(ledger.balance, balance);
      assert.isNull(yield* journal(root, ledger));
    }),
  );

  it.effect(
    "confirms an ambiguous submission on the next run without a second spend",
    () =>
      Effect.gen(function* () {
        const root = yield* workspace;
        const ledger: Ledger = { ...funded(), submission: "lost" };
        const pending = yield* run(root, ledger);
        const transaction = (yield* journal(root, ledger))?.transaction ?? "";
        const listed = yield* run(root, ledger);

        assert.deepStrictEqual(
          pending,
          ListingOutcome.Pending({ transaction }),
        );
        assert.deepStrictEqual(
          listed,
          ListingOutcome.Listed({ market: ROUND.market, transaction }),
        );
        assert.strictEqual(ledger.balance, 0n);
      }),
  );

  it.effect(
    "keeps simultaneous listings at different factories independent in one journal",
    () =>
      Effect.gen(function* () {
        const root = yield* workspace;
        const original = funded();
        const first = yield* run(root, original);

        const replacement = {
          ...RELEASE,
          factory: ContractId.make(
            "CAFQWCYLBMFQWCYLBMFQWCYLBMFQWCYLBMFQWCYLBMFQWCYLBMFQX4KO",
          ),
          resolver: ContractId.make(
            "CAGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAZTCD",
          ),
        };

        const other = funded(replacement);
        const request = { ...REQUEST, release: "other.json" };

        yield* Effect.promise(() =>
          writeFile(join(root, request.release), JSON.stringify(replacement)),
        );

        const second = yield* run(root, other, request, replacement);

        assert(ListingOutcome.$is("Listed")(first));
        assert(ListingOutcome.$is("Listed")(second));
        assert.notStrictEqual(second.transaction, first.transaction);
        assert.deepStrictEqual(yield* run(root, original), first);
      }),
  );

  it.effect(
    "reconciles a round already listed and flags one listed with other terms",
    () =>
      Effect.gen(function* () {
        const root = yield* workspace;
        const listed = { ...funded(), registry: new Map([[START, ROUND]]) };

        const conflicting = {
          ...funded(),
          registry: new Map([
            [START, { ...ROUND, listing: { ...ROUND.listing, amount: 1n } }],
          ]),
        };

        assert.deepStrictEqual(
          yield* run(root, listed),
          ListingOutcome.AlreadyListed({ market: ROUND.market }),
        );
        assert.strictEqual(
          yield* run(root, conflicting).pipe(
            Effect.flip,
            Effect.map((error) => error._tag),
          ),
          "ListingConflict",
        );
      }),
  );
});
