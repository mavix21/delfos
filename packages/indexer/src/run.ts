import { databaseLayer } from "@delfos/relayer/database";
import {
  Clock,
  Config,
  Console,
  Effect,
  Layer,
  Match,
  Predicate,
  Schedule,
} from "effect";

import { advance } from "./index.ts";
import { EventSource } from "./scan.ts";

const reconnecting = Schedule.min([
  Schedule.exponential("1 second"),
  Schedule.spaced("30 seconds"),
]);

const isPassing = Predicate.or(
  Predicate.isTagged("ScanFailed"),
  Predicate.isTagged("SqlError"),
);

const report = Effect.fn("report")(function* (progress: string) {
  const time = new Date(yield* Clock.currentTimeMillis).toLocaleTimeString(
    "en-GB",
  );

  yield* Console.log(`${time}  ${progress}`);
});

const count = (amount: number, noun: string) =>
  `${amount} ${noun}${amount === 1 ? "" : "s"}`;

const follow = Effect.gen(function* () {
  let isCaughtUp = false;

  const step = Effect.gen(function* () {
    const batch = yield* advance;

    if (batch === null) {
      if (!isCaughtUp)
        yield* report("Up to date. New markets and trades appear here.");

      isCaughtUp = true;

      return yield* Effect.sleep("4 seconds");
    }

    const { start, through, listings, events } = batch;

    if (!isCaughtUp || listings + events > 0)
      yield* report(
        `Saved ledgers ${start} to ${through}: ${count(listings, "new market")}, ${count(events, "market event")}`,
      );
  });

  return yield* Effect.forever(
    step.pipe(
      Effect.tapErrorTag("ScanFailed", () =>
        report("Testnet did not answer, trying again."),
      ),
      Effect.tapErrorTag("SqlError", ({ message }) =>
        report(
          `Postgres did not answer, trying again: ${message}. \`bun run setup\` starts and migrates it.`,
        ),
      ),
      Effect.retry({ schedule: reconnecting, while: isPassing }),
    ),
  );
});

const main = Effect.gen(function* () {
  const url = yield* Config.Redacted("DATABASE_URL");

  yield* report("Following Delfos markets from testnet into Postgres.");

  return yield* follow.pipe(
    Effect.provide(Layer.merge(databaseLayer(url), EventSource.testnet)),
  );
});

const explain = Match.type<Effect.Error<typeof main>>().pipe(
  Match.tag(
    "ConfigError",
    () => "DATABASE_URL is missing. Run `bun run setup` first.",
  ),
  Match.tag(
    "HistoryGap",
    ({ next, oldest }) =>
      `This database stops at ledger ${next - 1} and testnet only keeps ${oldest} onwards. Trades in between are lost, so index into a new database.`,
  ),
  Match.orElse(({ message, _tag }) => message || _tag),
);

await Effect.runPromise(
  main.pipe(
    Effect.catch((error) =>
      report(explain(error)).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
