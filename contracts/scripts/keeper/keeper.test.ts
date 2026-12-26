import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import {
  AGREEING,
  fakeHouseChain,
  fakeTestnetRpc,
  ledgerFor,
  type Ledger,
} from "../house/fake-chain.ts";
import { Attempts, type Attempt } from "../house/journal.ts";
import { ListingOutcome } from "../house/listing.ts";
import {
  BTC_SEED,
  HouseAccount,
  roundOf,
  type Release,
} from "../house/terms.ts";
import {
  ContractId,
  Digest,
  SignerAlias,
  TESTNET_USDC,
} from "../release-schema.ts";
import { keepRounds } from "./keeper.ts";
import { ReleaseWatch, type ReleaseHealth } from "./release-watch.ts";
import { Report, Reports } from "./reports.ts";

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

const WINNER = RELEASE.factory;
const LOSER = RELEASE.resolver;
const CASHED_OUT = ROUND.market;
const REFUSED = RELEASE.usdc;
const LEFT_BEHIND = RELEASE.provider;

const testnet = (now: number): Ledger => ({
  ...ledgerFor(RELEASE),
  now,
  publicationDelay: 30,
  balance: 2n * BTC_SEED,
  codec: Effect.succeed,
});

const HEALTHY: ReleaseHealth = {
  feed_problem: null,
  changed_feeds: [],
  renew: [],
};

const memory = (attempts = new Map<number, Attempt>(), writeSeconds = 0) =>
  Layer.succeed(
    Attempts,
    Attempts.of({
      read: (start) => Effect.sync(() => attempts.get(start) ?? null),
      record: (attempt) =>
        Effect.sync(() => void attempts.set(attempt.start, attempt)).pipe(
          Effect.delay(`${writeSeconds} seconds`),
        ),
      forget: (start) => Effect.sync(() => void attempts.delete(start)),
    }),
  );

const keep = Effect.fn("keep")(function* (
  ledger: Ledger,
  seconds: number,
  inspect: Effect.Effect<ReleaseHealth> = Effect.succeed(HEALTHY),
  journal: Layer.Layer<Attempts> = memory(),
) {
  const reports: Array<Report> = [];

  const fiber = yield* keepRounds(RELEASE, {
    house: SignerAlias.make("house"),
    payer: SignerAlias.make("payer"),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        fakeHouseChain(RELEASE, ledger),
        fakeTestnetRpc(RELEASE, ledger),
        journal,
        Layer.succeed(ReleaseWatch, ReleaseWatch.of({ inspect })),
        Layer.succeed(
          Reports,
          Reports.of({
            publish: (report) => Effect.sync(() => void reports.push(report)),
          }),
        ),
      ),
    ),
    Effect.forkChild,
  );

  for (let second = 0; second < seconds; second += 1) {
    yield* TestClock.adjust("1 second");
  }

  yield* Fiber.interrupt(fiber);

  return reports;
});

const fixed = (...times: ReadonlyArray<number>) =>
  new Map(times.map((at) => [at, { ...AGREEING, visibleFrom: at }] as const));

const coverage = (reports: ReadonlyArray<Report>, time: number) => {
  const captured = reports
    .filter(Report.$is("Captured"))
    .find(({ at }) => at === time);

  return { redstone: captured?.redstone, chainlink: captured?.chainlink };
};

describe("round keeper", () => {
  it.effect(
    "captures each grid time once published, lists the round, resolves it and recovers its seed",
    () =>
      Effect.gen(function* () {
        const ledger = testnet(START - 5);

        const reports = yield* keep(ledger, 370);

        assert.deepStrictEqual(
          [...ledger.registry.keys()],
          [START, START + 300],
        );
        assert.strictEqual(ledger.finality.get(ROUND.market), "Yes");
        assert.strictEqual(ledger.balance, BTC_SEED);
        assert.isBelow(
          ledger.fixings.get(START + 300)?.visibleFrom ?? Infinity,
          START + 340,
        );
        assert.deepStrictEqual(coverage(reports, START), AGREEING);
      }),
  );

  it.effect(
    "voids a round whose close was missed and captures on time behind a slow backlog",
    () =>
      Effect.gen(function* () {
        const ledger = testnet(START + 1_200);

        ledger.stateReadSeconds = 8;
        ledger.fixings = fixed(START);

        for (let start = START - 80 * 300; start < START; start += 300) {
          const round = roundOf(RELEASE, start);

          ledger.registry.set(start, round);
          ledger.finality.set(round.market, "No");
          ledger.returnedPools.add(round.market);
        }

        ledger.registry.set(START, ROUND);

        const reports = yield* keep(ledger, 120);

        assert.strictEqual(ledger.finality.get(ROUND.market), "Void");
        assert.isTrue(
          reports.some(
            (report) =>
              Report.$is("Resolved")(report) &&
              report.market === ROUND.market &&
              report.result === "Void",
          ),
        );
        assert.isBelow(
          ledger.fixings.get(START + 1_200)?.visibleFrom ?? Infinity,
          START + 1_240,
        );
      }),
  );

  it.effect(
    "pays each payable winner once, even after the pool was returned, and still captures on time",
    () =>
      Effect.gen(function* () {
        const ledger = testnet(START + 595);
        const earlier = roundOf(RELEASE, START - 300);
        const yes = { yes: 3n, no: 0n };
        const no = { yes: 0n, no: 5n };
        const nothing = { yes: 0n, no: 0n };

        ledger.fixings = fixed(START - 300, START, START + 300);
        ledger.registry.set(earlier.start, earlier).set(START, ROUND);
        ledger.finality.set(earlier.market, "No");
        ledger.returnedPools.add(earlier.market);
        ledger.submissionSeconds = 18;
        ledger.refusedOwners.add(REFUSED);
        ledger.positions.set(earlier.market, new Map([[LEFT_BEHIND, no]])).set(
          ROUND.market,
          new Map([
            [REFUSED, yes],
            [WINNER, yes],
            [LOSER, no],
            [CASHED_OUT, nothing],
          ]),
        );

        const reports = yield* keep(ledger, 150);

        assert.deepStrictEqual(
          reports
            .filter(Report.$is("WinnerPaid"))
            .map(({ market, owner }) => ({ market, owner })),
          [
            { market: ROUND.market, owner: WINNER },
            { market: earlier.market, owner: LEFT_BEHIND },
          ],
        );
        assert.deepStrictEqual(
          reports.filter(Report.$is("PayoutRefused")).map(({ owner }) => owner),
          [REFUSED],
        );
        assert.isBelow(
          ledger.fixings.get(START + 600)?.visibleFrom ?? Infinity,
          START + 660,
        );
        assert.deepStrictEqual(
          ledger.positions.get(earlier.market),
          new Map([[LEFT_BEHIND, nothing]]),
        );
        assert.deepStrictEqual(
          ledger.positions.get(ROUND.market),
          new Map([
            [REFUSED, yes],
            [WINNER, nothing],
            [LOSER, no],
            [CASHED_OUT, nothing],
          ]),
        );
      }),
  );

  it.effect(
    "frees the seed of each newest ended round in time to list the next one, whatever backlog a restart finds",
    () =>
      Effect.gen(function* () {
        const ledger = testnet(START + 34);
        const seeded = START - 4_200;

        ledger.balance = BTC_SEED - 1n;
        ledger.submissionSeconds = 10;

        for (let start = START - 27_000; start < START - 12_000; start += 300) {
          const round = roundOf(RELEASE, start);

          ledger.registry.set(start, round);
          ledger.finality.set(round.market, "Yes");
          ledger.returnedPools.add(round.market);
          ledger.positions.set(
            round.market,
            new Map([[WINNER, { yes: 3n, no: 0n }]]),
          );
        }

        ledger.registry.set(seeded, roundOf(RELEASE, seeded));

        const reports = yield* keep(ledger, 355);

        assert.isTrue(ledger.registry.has(START));
        assert.isTrue(ledger.registry.has(START + 300));
        assert.deepInclude(
          reports,
          Report.Listing({
            start: START,
            outcome: ListingOutcome.Skipped({ reason: "unfunded" }),
          }),
        );
      }),
  );

  it.effect(
    "still pays an older winner while the newest rounds cannot be resolved",
    () =>
      Effect.gen(function* () {
        const ledger = testnet(START + 34);
        const older = roundOf(RELEASE, START - 5_100);
        const unreadable = roundOf(RELEASE, START - 4_800);

        ledger.registry.set(unreadable.start, unreadable);
        ledger.unreadableMarkets.add(unreadable.market);

        for (const start of [START - 4_200, START - 4_500]) {
          const stuck = roundOf(RELEASE, start);

          ledger.registry.set(start, stuck);
          ledger.stuckMarkets.add(stuck.market);
        }

        ledger.registry.set(older.start, older);
        ledger.finality.set(older.market, "Yes");
        ledger.positions.set(
          older.market,
          new Map([[WINNER, { yes: 3n, no: 0n }]]),
        );

        const reports = yield* keep(ledger, 300);

        assert.deepStrictEqual(
          reports.filter(Report.$is("WinnerPaid")).map(({ market }) => market),
          [older.market],
        );
      }),
  );

  it.effect.each([
    { phase: "waiting for the opening", publicationDelay: 30, signed: false },
    {
      phase: "recording the signed listing",
      publicationDelay: 0,
      signed: true,
    },
  ])(
    "keeps capturing but stops listing when a feed fails while $phase",
    ({ publicationDelay, signed }) =>
      Effect.gen(function* () {
        const ledger = testnet(START - 285);
        const attempts = new Map<number, Attempt>();
        const problem = "The live redstone feed does not match";

        ledger.publicationDelay = publicationDelay;

        const reports = yield* keep(
          ledger,
          400,
          Effect.map(Clock.currentTimeMillis, (elapsed) =>
            elapsed < 300_000 ? HEALTHY : { ...HEALTHY, feed_problem: problem },
          ),
          memory(attempts, 20),
        );

        assert.strictEqual(attempts.has(START), signed);
        assert.isFalse(ledger.registry.has(START));
        assert.isTrue(ledger.fixings.has(START));
        assert.deepInclude(
          reports,
          Report.ListingPaused({ start: START, problem }),
        );
      }),
  );

  it.effect("reports a close nobody captured before its window ends", () =>
    Effect.gen(function* () {
      const ledger = testnet(START - 5);
      const ending = roundOf(RELEASE, START - 300);

      ledger.registry.set(ending.start, ending);
      ledger.publicationDelay = Infinity;

      const reports = yield* keep(ledger, 910);

      assert.deepInclude(reports, Report.CaptureMissed({ at: START }));
      assert.notDeepInclude(reports, Report.CaptureMissed({ at: START + 300 }));
    }),
  );
});
