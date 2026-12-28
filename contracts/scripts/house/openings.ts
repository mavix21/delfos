import { Clock, Effect } from "effect";

import { OPENING_WINDOW, ROUND_LENGTH } from "./terms.ts";

const MARGIN = 15;
const FIRST_CLEAR_SECOND = OPENING_WINDOW + MARGIN;

export const secondsUntilClear = Effect.fn("secondsUntilClear")(function* (
  workSeconds: number,
) {
  const second =
    Math.floor((yield* Clock.currentTimeMillis) / 1000) % ROUND_LENGTH;

  const isClear =
    second >= FIRST_CLEAR_SECOND &&
    second < ROUND_LENGTH - workSeconds - MARGIN;

  return isClear
    ? 0
    : (FIRST_CLEAR_SECOND - second + ROUND_LENGTH) % ROUND_LENGTH;
});
