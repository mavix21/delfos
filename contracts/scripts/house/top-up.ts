import { PURCHASE_SECONDS } from "@delfos/relayer/restock";
import { Clock, Console, Effect } from "effect";

import { OPENING_WINDOW, ROUND_LENGTH } from "./terms.ts";

const MARGIN = 15;
const FIRST_SAFE_SECOND = OPENING_WINDOW + MARGIN;
const LAST_SAFE_SECOND = ROUND_LENGTH - PURCHASE_SECONDS - MARGIN;

const awaitListingsDone = Effect.gen(function* () {
  const second =
    Math.floor((yield* Clock.currentTimeMillis) / 1000) % ROUND_LENGTH;

  if (second >= FIRST_SAFE_SECOND && second < LAST_SAFE_SECOND) return;

  const wait = (FIRST_SAFE_SECOND - second + ROUND_LENGTH) % ROUND_LENGTH;

  yield* Console.log(
    `Waiting ${wait} seconds, so the keeper can open the next BTC round first.`,
  );
  yield* Effect.sleep(`${wait} seconds`);
});

export const topUp = Effect.fn("topUp")(function* <E, R>(
  target: number,
  lot: number,
  held: Effect.Effect<number, E, R>,
  buy: Effect.Effect<void, E, R>,
) {
  yield* awaitListingsDone;

  const lots = Math.max(0, Math.ceil((target - (yield* held)) / lot));

  for (let bought = 0; bought < lots; bought += 1) {
    yield* awaitListingsDone;
    yield* buy;
  }

  return lots;
});
