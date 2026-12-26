import { Clock, Effect } from "effect";

import { SponsorshipAnswer } from "../../src/answer.ts";
import { type Capability, Journal } from "../../src/journal.ts";
import { watchCapacity } from "./capacity.ts";
import { newCustomer, unexpected } from "./customer.ts";
import { passed } from "./report.ts";
import type { Stage } from "./stage.ts";

const CROWD = 5;

const { Unavailable } = SponsorshipAnswer.guards;

export const rehearsePauses = Effect.fn("rehearsePauses")(function* (
  stage: Stage,
) {
  const setPaused = (capability: Capability, paused: boolean) =>
    Journal.pipe(
      Effect.flatMap((journal) => journal.setPaused(capability, paused)),
      Effect.provide(stage.shared),
    );

  yield* setPaused("funding", true);
  const waiting = yield* newCustomer(stage);

  yield* waiting.register;
  yield* waiting.untilCredit("Unavailable");
  yield* waiting.creation;

  yield* passed("paused funding still creates accounts", {
    account: waiting.account,
  });

  yield* setPaused("sponsorship", true);
  yield* setPaused("funding", false);
  yield* waiting.untilCredit("Added");

  const refused = yield* newCustomer(stage);
  const answer = yield* refused.register;

  if (!Unavailable(answer)) {
    return yield* unexpected("no creation while sponsorship is paused", answer);
  }

  yield* passed("paused sponsorship still pays a waiting credit", {
    account: waiting.account,
  });

  yield* setPaused("sponsorship", false);
  yield* refused.untilCredit("Added");

  yield* passed("a refused creation resumes with the same passkey", {
    account: refused.account,
  });
});

export const rehearseCrowd = Effect.fn("rehearseCrowd")(function* (
  stage: Stage,
) {
  const crowd = yield* Effect.replicateEffect(newCustomer(stage), CROWD);
  const startedAt = yield* Clock.currentTimeMillis;

  const { result: arrivals, peak } = yield* watchCapacity(
    stage,
    CROWD,
    Effect.forEach(
      crowd,
      Effect.fn("arrive")(function* (customer) {
        const { _tag } = yield* customer.register;

        yield* customer.untilCredit("Added");

        const now = yield* Clock.currentTimeMillis;

        return { answer: _tag, seconds: Math.round((now - startedAt) / 1_000) };
      }),
      { concurrency: "unbounded" },
    ),
  );

  yield* passed("customers arriving together share one address and sponsor", {
    firstAnswers: arrivals.map(({ answer }) => answer),
    secondsToCredit: arrivals.map(({ seconds }) => seconds),
    ...peak,
  });

  return crowd;
});
