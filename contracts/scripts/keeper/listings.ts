import { isDeepStrictEqual } from "node:util";

import { Effect, Ref } from "effect";

import { HouseChain } from "../house/chain.ts";
import {
  listBtcRound,
  ListingAllowed,
  ListingOutcome,
} from "../house/listing.ts";
import { OPENING_WINDOW, ROUND_LENGTH, type Release } from "../house/terms.ts";
import { Report, Reports, retryable, roundAt } from "./reports.ts";

const LISTING_LIMIT = "2 minutes";

const isDecided = ListingOutcome.$match({
  Listed: () => true,
  AlreadyListed: () => true,
  Skipped: ({ reason }) => reason !== "unfunded" && reason !== "paused",
  Pending: () => false,
  Failed: () => false,
});

export const listingKeeper = (
  release: Release,
  house: string,
  pause: Ref.Ref<string | null>,
) => {
  const attempt = retryable();
  const allowed = Effect.map(Ref.get(pause), (problem) => problem === null);
  let decided: number | null = null;
  let latest: ReturnType<typeof Report.Listing> | null = null;

  return Effect.gen(function* () {
    const chain = yield* HouseChain;
    const { publish } = yield* Reports;
    const now = yield* attempt("read the ledger time", chain.ledgerTime);

    if (now === null) return;

    const start = now - (now % ROUND_LENGTH);

    if (start === decided) return;

    const lastChance = now >= start + OPENING_WINDOW;
    const problem = yield* Ref.get(pause);

    if (problem !== null) {
      if (!lastChance) return;

      decided = start;

      return yield* publish(Report.ListingPaused({ start, problem }));
    }

    const outcome = yield* attempt(
      `open ${roundAt(start)}`,
      listBtcRound(release, start, house).pipe(
        Effect.provideService(ListingAllowed, allowed),
      ),
      LISTING_LIMIT,
    );

    if (outcome === null) return;

    if (lastChance || isDecided(outcome)) decided = start;

    const listing = Report.Listing({ start, outcome });

    if (isDeepStrictEqual(listing, latest)) return;

    latest = listing;

    yield* publish(listing);
  });
};
