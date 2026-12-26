import { parseArgs } from "node:util";

import { Ledger } from "@delfos/account/ledger";
import { Console, Effect, Option } from "effect";

import { reportCosts } from "./rehearsal/costs.ts";
import { verifyIsolation } from "./rehearsal/isolation.ts";
import { rehearseReturn, rehearseSetup } from "./rehearsal/onboarding.ts";
import { leftOpen } from "./rehearsal/report.ts";
import { rehearseCrowd, rehearsePauses } from "./rehearsal/sharing.ts";
import type { Customer } from "./rehearsal/customer.ts";
import { openStage, type Stage } from "./rehearsal/stage.ts";
import {
  rehearseArchivedReturn,
  rehearseRenewal,
} from "./rehearsal/storage.ts";
import {
  CROWD_SECONDS,
  openRound,
  rehearseFailedTrade,
  rehearseTrades,
  rehearseTradingCrowd,
  TRADING_SECONDS,
} from "./rehearsal/trading.ts";

const NO_ROUND =
  "no BTC round is listed; keep the round keeper running and rehearse again";

const { values } = parseArgs({ options: { host: { type: "string" } } });

const rehearseRounds = Effect.fn("rehearseRounds")(function* (
  stage: Stage,
  customer: Customer,
  crowd: ReadonlyArray<Customer>,
) {
  const round = yield* openRound(TRADING_SECONDS);

  if (Option.isNone(round)) {
    return yield* leftOpen(
      "buying, cashing out, cancelling, failing and trading together",
      NO_ROUND,
    );
  }

  yield* rehearseTrades(stage, customer, round.value);

  const next = yield* openRound(CROWD_SECONDS);

  if (Option.isNone(next)) {
    return yield* leftOpen("failing and trading together", NO_ROUND);
  }

  const [withCash = customer] = crowd;

  yield* rehearseFailedTrade(stage, withCash, next.value);
  yield* rehearseTradingCrowd(stage, crowd, next.value);
});

const rehearse = Effect.gen(function* () {
  const stage = yield* openStage();
  const customer = yield* rehearseSetup(stage);

  yield* rehearseReturn(stage, customer);
  yield* rehearsePauses(stage);

  const crowd = yield* rehearseCrowd(stage);

  yield* rehearseRenewal(stage);
  yield* rehearseArchivedReturn(stage);

  yield* rehearseRounds(stage, customer, crowd);
  yield* reportCosts(stage, customer);
  yield* leftOpen(
    "a real handset with a synced passkey",
    "no software passkey can stand in for one",
  );
  yield* leftOpen(
    "the hosted signing host",
    "once it is served, run bun run rehearse --host <signing host>",
  );
}).pipe(Effect.scoped, Effect.provide(Ledger.testnet));

const main = Effect.gen(function* () {
  yield* values.host ? verifyIsolation(values.host) : rehearse;
});

await Effect.runPromise(
  main.pipe(
    Effect.catch((error) =>
      Console.error(error.message).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
