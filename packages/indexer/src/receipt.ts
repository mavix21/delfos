import { LedgerUnavailable } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { reader, RESOLVER } from "@delfos/account/round";
import { eventPlan, verifyFootball } from "@delfos/account/trade";
import { Address, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { Evidence, Fixing } from "./responses.ts";
import type { round } from "./reads.ts";

const fixing = Effect.fn("fixing")(function* (time: bigint) {
  const ledger = yield* Ledger;

  const answer = yield* ledger.read(reader.sponsor, RESOLVER, "fixing", [
    nativeToScVal(time, { type: "u64" }),
  ]);

  const unavailable = new LedgerUnavailable({ request: "fixing" });

  if (Option.isNone(answer)) return yield* unavailable;

  const record = yield* Schema.decodeUnknownEffect(Fixing)(
    scValToNative(answer.value),
  );

  if (record.t !== time || record.primary.timestamp !== time)
    return yield* unavailable;

  return record;
});

export const receipt = Effect.fn("receipt")(function* (
  found: Effect.Success<ReturnType<typeof round>>,
) {
  if (!found) return null;

  if (found.fixture) {
    const cutoff = yield* verifyFootball(reader, found.market);
    const ledger = yield* Ledger;

    const answer = yield* ledger.read(
      reader.sponsor,
      eventPlan.resolver,
      "receipt",
      [Address.fromString(found.market).toScVal()],
    );

    const unavailable = new LedgerUnavailable({ request: "receipt" });

    if (Option.isNone(answer)) return yield* unavailable;

    const evidence = yield* Schema.decodeUnknownEffect(Evidence)(
      scValToNative(answer.value),
    );

    if (
      cutoff !== found.cutoff ||
      evidence.rules.fixture.kickoff !== cutoff ||
      evidence.rules.fixture.id !== found.fixture.id
    )
      return yield* unavailable;

    return { ...found, ...evidence };
  }

  const evidence = yield* Effect.all(
    {
      opening: fixing(found.start),
      closing:
        found.final && found.final.reason !== "MissingClose"
          ? fixing(found.cutoff)
          : Effect.succeed(null),
    },
    { concurrency: 2 },
  );

  return { ...found, ...evidence };
});
