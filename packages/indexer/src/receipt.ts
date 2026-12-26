import { LedgerUnavailable } from "@delfos/account/errors";
import { Ledger } from "@delfos/account/ledger";
import { reader, RESOLVER } from "@delfos/account/round";
import { nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import type { round } from "./reads.ts";

const Verdict = Schema.Tuple([
  Schema.Literals([
    "Agreeing",
    "Divergent",
    "Invalid",
    "Future",
    "Stale",
    "Late",
  ]),
]);

const check = <S extends Schema.Top>(record: S) =>
  Schema.Union([
    Schema.Tuple([Schema.Literal("Unavailable"), Schema.Int]),
    Schema.Tuple([Schema.Literal("Read"), Verdict, record]),
  ]);

const Fixing = Schema.Struct({
  t: Schema.BigInt,
  ledger: Schema.Int,
  captured_at: Schema.BigInt,
  primary: Schema.Struct({ price: Schema.BigInt, timestamp: Schema.BigInt }),
  redstone: check(
    Schema.Struct({
      price: Schema.BigInt,
      package_timestamp: Schema.BigInt,
      write_timestamp: Schema.BigInt,
      decimals: Schema.BigInt,
    }),
  ),
  chainlink: check(
    Schema.Struct({
      answer: Schema.BigInt,
      round_id: Schema.BigInt,
      timestamp: Schema.BigInt,
    }),
  ),
});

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
