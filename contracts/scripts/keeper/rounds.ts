import { Clock, Effect, Schema } from "effect";

import { TestnetRpc } from "../btc/rpc.ts";
import {
  type Finality,
  HouseChain,
  type Shares,
  SubmissionUnknown,
} from "../house/chain.ts";
import {
  firstPossibleStart,
  listedMarkets,
  positionOwners,
  STARTS_PER_SEARCH,
  type ListedMarket,
} from "../house/discovery.ts";
import { OPENING_WINDOW, ROUND_LENGTH, type Release } from "../house/terms.ts";
import { send } from "./errand.ts";
import { Report, Reports, retryable, roundAt, timeOfDay } from "./reports.ts";

const CAPTURE_GRACE = 900;
const PRIMARY_UNAVAILABLE = 205;
const CONCURRENT_READS = 8;
const SHORTEST_REST = 30_000;
const LONGEST_REST = 900_000;

class PriceUnpublished extends Schema.TaggedError<PriceUnpublished>()(
  "PriceUnpublished",
  {},
) {
  override get message() {
    return "Reflector has not published it yet";
  }
}

type Result = Exclude<Finality, "Open">;

interface ResolvedMarket extends ListedMarket {
  readonly result: Result;
}

interface Claim extends ResolvedMarket {
  readonly owner: string;
}

const payout = ({ yes, no }: Shares, result: Result) =>
  ({ Yes: yes, No: no, Void: (yes + no) / 2n })[result];

const isOpenOrUnpaid = Effect.fn("isOpenOrUnpaid")(function* ({
  market,
}: ListedMarket) {
  const { finality, supply } = yield* (yield* HouseChain).state(market);

  return finality === "Open" || payout(supply, finality) > 0n;
});

const captureOrMiss = Effect.fn("captureOrMiss")(function* (
  release: Release,
  payer: string,
  at: number,
  now: number,
) {
  const chain = yield* HouseChain;
  const { publish } = yield* Reports;
  const recorded = yield* chain.fixing(release.resolver, at);

  if (recorded !== null) {
    return yield* publish(
      Report.Captured({ at, ...recorded, transaction: null }),
    );
  }

  const isTooLateToOpen = now >= at + OPENING_WINDOW;

  if (
    isTooLateToOpen &&
    (yield* chain.marketAt(release.factory, at - ROUND_LENGTH)) === null
  ) {
    return;
  }

  if (now >= at + CAPTURE_GRACE) {
    return yield* publish(Report.CaptureMissed({ at }));
  }

  const transaction = yield* send(payer, {
    contract: release.resolver,
    call: ["fix", "--t", String(at)],
    args: [{ u64: String(at) }],
  }).pipe(
    Effect.catchTag("CallRefused", (error) =>
      Effect.fail(
        error.code === PRIMARY_UNAVAILABLE ? new PriceUnpublished() : error,
      ),
    ),
  );

  const captured = yield* chain.fixing(release.resolver, at);

  if (captured === null) return yield* new SubmissionUnknown({ transaction });

  yield* publish(Report.Captured({ at, ...captured, transaction }));
});

const resolveRound = Effect.fn("resolveRound")(function* (
  release: Release,
  payer: string,
  { start, market }: ListedMarket,
) {
  const chain = yield* HouseChain;
  const { publish } = yield* Reports;
  let { finality: result } = yield* chain.state(market);
  let transaction: string | null = null;

  if (result === "Open") {
    transaction = yield* send(payer, {
      contract: release.resolver,
      call: ["resolve", "--market", market],
      args: [{ address: market }],
    });
    ({ finality: result } = yield* chain.state(market));

    if (result === "Open") return yield* new SubmissionUnknown({ transaction });
  }

  yield* publish(Report.Resolved({ start, market, result, transaction }));

  return { start, market, result };
});

const isOwed = Effect.fn("isOwed")(function* ({
  market,
  owner,
  result,
}: Claim) {
  const chain = yield* HouseChain;

  return payout(yield* chain.position(market, owner), result) > 0n;
});

export const findClaims = Effect.fn("findClaims")(function* (
  round: ResolvedMarket,
) {
  const owners = yield* positionOwners(round);

  return yield* Effect.filter(
    owners.map((owner): Claim => ({ ...round, owner })),
    isOwed,
    { concurrency: CONCURRENT_READS },
  );
});

export const payWinner = Effect.fn("payWinner")(
  function* (payer: string, claim: Claim) {
    const { start, market, owner } = claim;
    let transaction: string | null = null;

    if (yield* isOwed(claim)) {
      transaction = yield* send(payer, {
        contract: market,
        call: ["redeem_for", "--owner", owner],
        args: [{ address: owner }],
      });

      if (yield* isOwed(claim)) {
        return yield* new SubmissionUnknown({ transaction });
      }
    }

    yield* (yield* Reports).publish(
      Report.WinnerPaid({ start, market, owner, transaction }),
    );
  },
  (paying, _payer, { start, market, owner }) =>
    Effect.catchTag(paying, "CallRefused", ({ message: problem }) =>
      Effect.flatMap(Reports, ({ publish }) =>
        publish(Report.PayoutRefused({ start, market, owner, problem })),
      ),
    ),
);

export const returnPool = Effect.fn("returnPool")(function* (
  payer: string,
  { start, market }: ListedMarket,
) {
  const chain = yield* HouseChain;
  const { publish } = yield* Reports;
  let transaction: string | null = null;

  if (yield* chain.isPoolFunded(market)) {
    transaction = yield* send(payer, {
      contract: market,
      call: ["redeem_pool"],
      args: [],
    });

    if (yield* chain.isPoolFunded(market)) {
      return yield* new SubmissionUnknown({ transaction });
    }
  }

  yield* publish(Report.PoolReturned({ start, market, transaction }));
});

export const roundKeeper = (release: Release, payer: string) => {
  const attempt = retryable();
  const awaited = new Set<number>();
  const unresolved = new Set<ListedMarket>();
  const unsearched = new Set<ResolvedMarket>();
  const claims = new Set<Claim>();
  const unreturned = new Set<ListedMarket>();
  let newestAwaited: number | null = null;

  let searched: { readonly from: number; readonly through: number } | null =
    null;

  let oldest: number | null = null;

  const awaitGridTimes = (now: number) => {
    const newest = now - (now % ROUND_LENGTH);
    let at = (newestAwaited ?? newest - CAPTURE_GRACE) + ROUND_LENGTH;

    for (; at <= newest; at += ROUND_LENGTH) awaited.add(at);

    newestAwaited = newest;
  };

  const isClosed = ({ start }: ListedMarket) => {
    const end = start + ROUND_LENGTH;

    return newestAwaited !== null && end <= newestAwaited && !awaited.has(end);
  };

  const findEndedRounds = Effect.gen(function* () {
    const { closeTime: now } = yield* (yield* TestnetRpc).latestLedger;
    const newestEnded = now - (now % ROUND_LENGTH) - ROUND_LENGTH;

    const searching = searched ?? {
      from: newestEnded + ROUND_LENGTH,
      through: newestEnded,
    };

    oldest ??= yield* firstPossibleStart(release.factory);

    const isBehind = searching.through < newestEnded;

    const from = isBehind
      ? searching.through + ROUND_LENGTH
      : Math.max(oldest, searching.from - STARTS_PER_SEARCH * ROUND_LENGTH);

    const through = isBehind
      ? Math.min(
          newestEnded,
          searching.through + STARTS_PER_SEARCH * ROUND_LENGTH,
        )
      : searching.from - ROUND_LENGTH;

    if (from > through) return null;

    const listed = yield* listedMarkets(release.factory, from, through);

    searched = {
      from: Math.min(from, searching.from),
      through: Math.max(through, searching.through),
    };

    return listed;
  });

  const search = Effect.gen(function* () {
    const listed = yield* attempt("find ended rounds", findEndedRounds);

    if (listed === null) return true;

    yield* Effect.forEach(
      listed.toReversed(),
      (round) =>
        Effect.map(
          attempt(`settle ${roundAt(round.start)}`, isOpenOrUnpaid(round)),
          (pending) => {
            if (pending !== false) unresolved.add(round);
          },
        ),
      { concurrency: CONCURRENT_READS, discard: true },
    );

    return false;
  });

  const captureDue = Effect.gen(function* () {
    const chain = yield* HouseChain;
    const now = yield* attempt("read the ledger time", chain.ledgerTime);

    if (now === null) return;

    awaitGridTimes(now);

    for (const at of [...awaited].toReversed()) {
      yield* attempt(
        `record the ${timeOfDay(at)} BTC price`,
        captureOrMiss(release, payer, at, now).pipe(
          Effect.andThen(Effect.sync(() => awaited.delete(at))),
        ),
      );
    }
  });

  const rests = new WeakMap<
    ListedMarket,
    { readonly length: number; readonly until: number }
  >();

  const restAfterFailure = Effect.fn("restAfterFailure")(function* (
    item: ListedMarket,
  ) {
    const previous = rests.get(item)?.length ?? SHORTEST_REST / 2;
    const length = Math.min(previous * 2, LONGEST_REST);

    rests.set(item, {
      length,
      until: (yield* Clock.currentTimeMillis) + length,
    });
  });

  const takeNext = Effect.fn("takeNext")(function* <
    A extends ListedMarket,
    E extends { readonly message: string },
    R,
  >(
    queue: Set<A>,
    task: (item: A) => string,
    work: (item: A) => Effect.Effect<void, E, R>,
    isReady: (item: A) => boolean = () => true,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const ready = [...queue].filter(isReady);

    const [newestRested] = ready
      .filter((item) => (rests.get(item)?.until ?? 0) <= now)
      .toSorted((one, other) => other.start - one.start);

    const item = newestRested ?? ready[0];

    if (item === undefined) return;

    queue.delete(item);
    queue.add(item);

    const isDone = yield* attempt(task(item), Effect.as(work(item), true));

    if (isDone) {
      queue.delete(item);
      rests.delete(item);
    } else {
      yield* restAfterFailure(item);
    }

    yield* captureDue;
  });

  const tend = Effect.gen(function* () {
    yield* captureDue;

    yield* takeNext(
      unresolved,
      ({ start }) => `settle ${roundAt(start)}`,
      (ended) =>
        Effect.map(resolveRound(release, payer, ended), (round) => {
          unsearched.add(round);
          unreturned.add(ended);
        }),
      isClosed,
    );

    yield* takeNext(
      unsearched,
      ({ start }) => `find the winners of ${roundAt(start)}`,
      (round) =>
        Effect.map(findClaims(round), (found) => {
          for (const claim of found) claims.add(claim);
        }),
    );

    yield* takeNext(
      claims,
      ({ owner, start }) => `pay ${owner} for ${roundAt(start)}`,
      (claim) => payWinner(payer, claim),
    );

    yield* takeNext(
      unreturned,
      ({ start }) => `return the pool of ${roundAt(start)}`,
      (round) => returnPool(payer, round),
    );
  });

  return { tend, search };
};
