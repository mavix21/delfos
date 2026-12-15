import { Effect } from "effect";

import { HouseChain } from "./chain.ts";
import { ROUND_LENGTH, type Release, type Round } from "./terms.ts";

export const discover = Effect.fn("discover")(function* (
  release: Release,
  from: number,
  through: number,
) {
  const chain = yield* HouseChain;
  const rounds: Array<Round> = [];

  for (
    let start = Math.ceil(from / ROUND_LENGTH) * ROUND_LENGTH;
    start <= through;
    start += ROUND_LENGTH
  ) {
    const market = yield* chain.marketAt(release.factory, start);

    if (market !== null) {
      rounds.push({
        start,
        market,
        listing: yield* chain.listing(release.factory, market),
      });
    }
  }

  return rounds;
});
