import { Clock, Effect } from "effect";

import { DAILY_FEE_CEILING, Journal } from "./journal.ts";
import { SponsorQueue } from "./sponsor-queue.ts";

export const sharedCapacity = Effect.gen(function* () {
  const journal = yield* Journal;
  const queue = yield* SponsorQueue;
  const now = yield* Clock.currentTimeMillis;
  const day = new Date(now).toISOString().slice(0, 10);
  const { charged, reserved, paused } = yield* journal.budget(day);

  return {
    queue: yield* queue.length,
    remainingFeeStroops: String(DAILY_FEE_CEILING - charged - reserved),
    feeBudgetExhausted: paused,
    sponsorshipPaused: yield* journal.isPaused("sponsorship"),
    fundingPaused: yield* journal.isPaused("funding"),
  };
});
