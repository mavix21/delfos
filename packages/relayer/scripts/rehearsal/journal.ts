import { Ledger } from "@delfos/account/ledger";
import { tradeIn } from "@delfos/account/trade";
import { Effect, Option, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { RehearsalFailed } from "./report.ts";
import type { Stage } from "./stage.ts";

const isIncluded = Schema.is(Schema.Literals(["Succeeded", "Failed"]));

const SentEnvelope = Schema.Struct({
  hash: Schema.String,
  payer: Schema.String,
  account: Schema.String,
  purpose: Schema.Literals(["Operation", "Restore"]),
  outcome: Schema.NullOr(Schema.String),
  charged: Schema.NullOr(Schema.BigInt),
});

type CostKind = "creation" | "credit" | "buy" | "sell" | "restore";

export const sentEnvelopes = Effect.fn("sentEnvelopes")(function* ({
  connection,
}: Stage) {
  return yield* SqlClient.pipe(
    Effect.flatMap(
      (sql) => sql`
        select hash, payer, account, purpose, outcome, charged
        from sponsored_envelope order by position
      `,
    ),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(SentEnvelope))),
    Effect.provide(connection),
  );
});

export const chargedTransactions = Effect.fn("chargedTransactions")(function* (
  stage: Stage,
) {
  const ledger = yield* Ledger;
  const envelopes = yield* sentEnvelopes(stage);

  return yield* Effect.forEach(
    envelopes.filter(({ outcome }) => isIncluded(outcome)),
    Effect.fn("chargedTransaction")(function* (envelope) {
      const recorded = yield* ledger
        .historyTransaction(envelope.hash)
        .pipe(
          Effect.flatMap(Effect.fromOption),
          Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 10 }),
        );

      const charged = Option.getOrNull(recorded.charged);

      if (charged === null || charged !== envelope.charged) {
        return yield* new RehearsalFailed({
          check: `the charge journaled for ${envelope.hash}`,
          found: `${envelope.charged}, not the ledger's ${charged}`,
        });
      }

      return {
        hash: envelope.hash,
        account: envelope.account,
        successful: recorded.successful,
        charged,
        kind: kindOf(envelope, recorded.envelope, stage.release.sponsor),
      };
    }),
    { concurrency: 5 },
  );
});

const kindOf = (
  { purpose, payer }: typeof SentEnvelope.Type,
  transaction: string,
  sponsor: string,
): CostKind => {
  if (purpose === "Restore") return "restore";

  return Option.match(tradeIn(transaction), {
    onSome: ({ action }) => action,
    onNone: () => (payer === sponsor ? "creation" : "credit"),
  });
};
