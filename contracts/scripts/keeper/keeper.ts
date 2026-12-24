import { Effect, Ref } from "effect";

import type { Release } from "../house/terms.ts";
import type { SignerAlias } from "../release-schema.ts";
import { listingKeeper } from "./listings.ts";
import { ReleaseWatch } from "./release-watch.ts";
import { Report, Reports, retryable } from "./reports.ts";
import { roundKeeper } from "./rounds.ts";

const POLL = "3 seconds";
const WATCH_POLL = "5 minutes";
const WATCH_RETRY = "30 seconds";
const WATCH_LIMIT = "2 minutes";
const UNCHECKED = "The feeds are unchecked";

export interface Signers {
  readonly house: SignerAlias;
  readonly payer: SignerAlias;
}

const watchKeeper = (pause: Ref.Ref<string | null>) => {
  const attempt = retryable();

  return Effect.gen(function* () {
    const { inspect } = yield* ReleaseWatch;
    const health = yield* attempt("watch the release", inspect, WATCH_LIMIT);

    yield* Ref.set(pause, health === null ? UNCHECKED : health.feed_problem);

    if (health !== null) {
      yield* (yield* Reports).publish(Report.Watched(health));
    }

    yield* Effect.sleep(
      health?.feed_problem === null ? WATCH_POLL : WATCH_RETRY,
    );
  });
};

export const keepRounds = Effect.fn("keepRounds")(function* (
  release: Release,
  { house, payer }: Signers,
) {
  const pause = yield* Ref.make<string | null>(UNCHECKED);

  const rounds = roundKeeper(release, payer);
  const tending = rounds.tend.pipe(Effect.andThen(Effect.sleep(POLL)));

  const searches = rounds.search.pipe(
    Effect.flatMap((isCaughtUp) =>
      isCaughtUp ? Effect.sleep(POLL) : Effect.void,
    ),
  );

  const listings = listingKeeper(release, house, pause).pipe(
    Effect.andThen(Effect.sleep(POLL)),
  );

  return yield* Effect.all(
    [
      Effect.forever(tending),
      Effect.forever(searches),
      Effect.forever(listings),
      Effect.forever(watchKeeper(pause)),
    ],
    { concurrency: "unbounded", discard: true },
  );
});
