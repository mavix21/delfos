import { Effect } from "effect";

import { HouseChain, SubmissionUnknown } from "../house/chain.ts";
import {
  firstPossibleStart,
  listedMarkets,
  STARTS_PER_SEARCH,
  type ListedMarket,
} from "../house/discovery.ts";
import { ROUND_LENGTH, type Release } from "../house/terms.ts";
import { send } from "./errand.ts";
import { Report, Reports, retryable } from "./reports.ts";

const CAPTURE_GRACE = 900;
const POOL_READS = 8;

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

  if (now >= at + CAPTURE_GRACE) {
    return yield* publish(Report.CaptureMissed({ at }));
  }

  const transaction = yield* send(payer, {
    contract: release.resolver,
    call: ["fix", "--t", String(at)],
    args: [{ u64: String(at) }],
  });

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
  let result = yield* chain.finality(market);
  let transaction: string | null = null;

  if (result === "Open") {
    transaction = yield* send(payer, {
      contract: release.resolver,
      call: ["resolve", "--market", market],
      args: [{ address: market }],
    });
    result = yield* chain.finality(market);

    if (result === "Open") return yield* new SubmissionUnknown({ transaction });
  }

  yield* publish(Report.Resolved({ start, market, result, transaction }));
});

const returnPool = Effect.fn("returnPool")(function* (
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
  const unreturned = new Set<ListedMarket>();
  let newestAwaited: number | null = null;
  let searchedThrough: number | null = null;

  const awaitGridTimes = (now: number) => {
    const newest = now - (now % ROUND_LENGTH);
    let at = (newestAwaited ?? newest - CAPTURE_GRACE) + ROUND_LENGTH;

    for (; at <= newest; at += ROUND_LENGTH) awaited.add(at);

    newestAwaited = newest;
  };

  const findEndedRounds = Effect.fn("findEndedRounds")(function* (now: number) {
    const chain = yield* HouseChain;

    searchedThrough ??=
      (yield* firstPossibleStart(release.factory)) - ROUND_LENGTH;

    const from = searchedThrough + ROUND_LENGTH;

    const through = Math.min(
      now - (now % ROUND_LENGTH) - ROUND_LENGTH,
      searchedThrough + STARTS_PER_SEARCH * ROUND_LENGTH,
    );

    if (from > through) return;

    const listed = yield* listedMarkets(release.factory, from, through);

    const pending = yield* Effect.filter(
      listed,
      ({ market }) => chain.isPoolFunded(market),
      { concurrency: POOL_READS },
    );

    for (const round of pending) unresolved.add(round);

    searchedThrough = through;
  });

  return Effect.gen(function* () {
    const chain = yield* HouseChain;
    const now = yield* attempt("read the ledger time", chain.ledgerTime);

    if (now === null) return;

    awaitGridTimes(now);

    for (const at of [...awaited].toReversed()) {
      yield* attempt(
        `capture ${at}`,
        captureOrMiss(release, payer, at, now).pipe(
          Effect.andThen(Effect.sync(() => awaited.delete(at))),
        ),
      );
    }

    yield* attempt("find ended rounds", findEndedRounds(now));

    const ended = [...unresolved].find(
      ({ start }) => !awaited.has(start + ROUND_LENGTH),
    );

    if (ended !== undefined) {
      unresolved.delete(ended);
      unresolved.add(ended);

      yield* attempt(
        `resolve ${ended.start}`,
        resolveRound(release, payer, ended).pipe(
          Effect.andThen(
            Effect.sync(() => {
              unresolved.delete(ended);
              unreturned.add(ended);
            }),
          ),
        ),
      );
    }

    const [resolved] = unreturned;

    if (resolved !== undefined) {
      unreturned.delete(resolved);
      unreturned.add(resolved);

      yield* attempt(
        `return the pool of ${resolved.start}`,
        returnPool(payer, resolved).pipe(
          Effect.andThen(Effect.sync(() => unreturned.delete(resolved))),
        ),
      );
    }
  });
};
