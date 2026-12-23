import { Keypair } from "@stellar/stellar-sdk";
import { Config, Console, Effect, Layer, Redacted, Schema } from "effect";

import { databaseLayer } from "../src/database.ts";
import { RelayerMisconfigured } from "../src/errors.ts";
import { Capability, DAILY_FEE_CEILING, Journal } from "../src/journal.ts";
import { sharedCapacity } from "../src/shared-capacity.ts";
import { SponsorQueue } from "../src/sponsor-queue.ts";
import { restock } from "./restock.ts";

const USAGE =
  "Usage: bun run sponsorship status | restock | pause <sponsorship|funding> | resume <sponsorship|funding>";

const Command = Schema.Union([
  Schema.Tuple([Schema.Literals(["status", "restock"])]),
  Schema.Tuple([Schema.Literals(["pause", "resume"]), Capability]),
]);

class UnknownCommand extends Schema.TaggedError<UnknownCommand>()(
  "UnknownCommand",
  {},
) {
  override get message() {
    return USAGE;
  }
}

const treasuryKeys = Config.Redacted("TREASURY_SECRET").pipe(
  Effect.flatMap((secret) =>
    Effect.try({
      try: () => Keypair.fromSecret(Redacted.value(secret)),
      catch: () => new RelayerMisconfigured({ setting: "treasury key" }),
    }),
  ),
);

const operate = Effect.gen(function* () {
  const [action, capability] = yield* Schema.decodeUnknownEffect(Command)(
    process.argv.slice(2),
  ).pipe(Effect.mapError(() => new UnknownCommand()));

  if (capability) {
    const { setPaused } = yield* Journal;

    yield* setPaused(capability, action === "pause");
  }

  if (action === "restock") {
    yield* restock(yield* treasuryKeys);
    yield* Console.log("The treasury bought $100 in test money.");
  }

  yield* Console.log(yield* sharedCapacity);
});

const shared = Layer.unwrap(
  Effect.map(Config.Redacted("DATABASE_URL"), (url) =>
    Layer.merge(Journal.layer(DAILY_FEE_CEILING), SponsorQueue.layer).pipe(
      Layer.provide(databaseLayer(url)),
    ),
  ),
);

await Effect.runPromise(
  operate.pipe(
    Effect.provide(shared),
    Effect.catch((error) =>
      Console.error(error.message).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
