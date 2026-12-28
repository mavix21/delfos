import { PURCHASE_SECONDS } from "@delfos/relayer/restock";
import { Console, Effect } from "effect";

import { secondsUntilClear } from "./openings.ts";

const awaitListingsDone = Effect.gen(function* () {
  const wait = yield* secondsUntilClear(PURCHASE_SECONDS);

  if (wait === 0) return;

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
