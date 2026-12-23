import { NetworkCharge, SubmissionStatus } from "@delfos/account/submission";
import { Networks } from "@stellar/stellar-sdk";
import { Context, Data, Duration, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";

import {
  JournalUnavailable,
  RelayerMisconfigured,
  SponsorshipRejected,
} from "./errors.ts";

export const network = Networks.TESTNET;

export const DAILY_FEE_CEILING = 2_000_000_000n;

export const DAILY_CREDITS = 100;

const LOCK_WAIT = "2s";

const STATEMENT_LIMIT = Duration.seconds(5);

export const Purpose = Schema.Literals(["Operation", "Restore"]);

export type Purpose = typeof Purpose.Type;

export const Capability = Schema.Literals(["sponsorship", "funding"]);

export type Capability = typeof Capability.Type;

const Outcome = Schema.Literals(["Succeeded", "Failed", "Expired"]);

const Envelope = Schema.Struct({
  hash: Schema.String,
  purpose: Purpose,
  outcome: Schema.OptionFromNullOr(Outcome),
  ledger: Schema.OptionFromNullOr(Schema.Int),
});

export type JournaledEnvelope = typeof Envelope.Type;

const OutstandingEnvelope = Schema.Struct({
  ...Envelope.fields,
  account: Schema.String,
  requestId: Schema.String,
  payer: Schema.String,
  sequence: Schema.BigInt,
  sealed: Schema.Uint8Array,
});

export type OutstandingEnvelope = typeof OutstandingEnvelope.Type;

const BoundRequest = Schema.Struct({
  requestId: Schema.String,
  intentHash: Schema.String,
  nonce: Schema.OptionFromNullOr(Schema.BigInt),
});

const FeeTotals = Schema.Struct({
  charged: Schema.BigInt,
  reserved: Schema.BigInt,
  paused: Schema.Boolean,
});

export interface RequestIdentity {
  readonly requestId: string;
  readonly account: string;
  readonly nonce: Option.Option<bigint>;
  readonly intentHash: string;
}

export interface Claim {
  readonly payer: string;
  readonly capability: Capability;
  readonly holder: string;
}

export interface ReservedEnvelope {
  readonly hash: string;
  readonly purpose: Purpose;
  readonly sequence: bigint;
  readonly fee: bigint;
  readonly validUntil: bigint;
}

export interface SignedEnvelope {
  readonly envelope: string;
  readonly sealed: Uint8Array;
}

export interface FeeBudget {
  readonly day: string;
  readonly limit: bigint;
  readonly charged: bigint;
  readonly reserved: bigint;
  readonly paused: boolean;
}

export type Reservation = Data.TaggedEnum<{
  Reserved: { readonly envelope: string };
  Exhausted: {};
  Paused: {};
  Superseded: {};
  Unconfirmed: {};
}>;

export const Reservation = Data.taggedEnum<Reservation>();

export class Journal extends Context.Service<Journal>()(
  "@delfos/relayer/Journal",
  {
    make: Effect.fn("makeJournal")(function* (dailyLimit: bigint) {
      if (dailyLimit <= 0n || dailyLimit > DAILY_FEE_CEILING) {
        return yield* new RelayerMisconfigured({ setting: "fee budget" });
      }

      const sql = yield* SqlClient;

      const rows = <S extends Schema.Top>(
        schema: S,
        statement: Effect.Effect<ReadonlyArray<object>, SqlError>,
      ) =>
        statement.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(schema))),
        );

      const boundRequest = Effect.fn("boundRequest")(function* (
        request: RequestIdentity,
      ) {
        const nonce = Option.getOrNull(request.nonce);

        const bound = yield* rows(
          BoundRequest,
          sql`
            select request_id as "requestId", intent_hash as "intentHash", nonce
            from sponsored_request
            where network = ${network}
              and account = ${request.account}
              and (request_id = ${request.requestId} or nonce = ${nonce})
          `,
        );

        const same = bound.find(
          ({ requestId }) => requestId === request.requestId,
        );

        if (same && same.intentHash !== request.intentHash) {
          return yield* new SponsorshipRejected({ reason: "terms" });
        }

        if (bound.length > (same ? 1 : 0)) {
          return yield* new SponsorshipRejected({ reason: "nonce" });
        }

        return Option.fromNullishOr(same);
      });

      const feeTotals = Effect.fn("feeTotals")(function* (day: string) {
        const [totals] = yield* rows(
          FeeTotals,
          sql`
            select
              coalesce(sum(charged) filter (where charged_on = ${day}::date), 0)::bigint as charged,
              coalesce(sum(fee) filter (where sealed is not null), 0)::bigint as reserved,
              exists (
                select from fee_budget
                where network = ${network} and paused_on >= ${day}::date
              ) as paused
            from sponsored_envelope
            where network = ${network}
              and (sealed is not null or charged_on = ${day}::date)
          `,
        );

        return totals ?? { charged: 0n, reserved: 0n, paused: false };
      });

      const lockBudget = sql`
        insert into fee_budget (network) values (${network})
        on conflict (network) do nothing
      `.pipe(
        Effect.andThen(
          sql`select from fee_budget where network = ${network} for update`,
        ),
      );

      const pause = (day: string, committed: bigint, proposed: bigint) =>
        sql`
          update fee_budget set paused_on = ${day}::date where network = ${network}
        `.pipe(
          Effect.andThen(
            Effect.logError("Sponsorship paused: daily fee budget exhausted"),
          ),
          Effect.annotateLogs({
            alert: "fee-budget-exhausted",
            day,
            limit: String(dailyLimit),
            committed: String(committed),
            proposed: String(proposed),
          }),
        );

      const admitsFee = Effect.fn("admitsFee")(function* (
        day: string,
        fee: bigint,
      ) {
        const { charged, reserved, paused } = yield* feeTotals(day);

        if (paused) return false;

        if (charged + reserved + fee <= dailyLimit) return true;

        yield* pause(day, charged + reserved, fee);

        return false;
      });

      const isPaused = (capability: Capability) =>
        sql`
          select from capability_pause
          where network = ${network} and capability = ${capability}
        `.pipe(Effect.map((found) => found.length > 0));

      const admitsCredit = Effect.fn("admitsCredit")(function* (
        { capability, payer }: Claim,
        day: string,
      ) {
        if (capability !== "funding") return true;

        const admitted = yield* sql`
          select where (
            select count(*) from sponsored_envelope
            where network = ${network}
              and payer = ${payer}
              and purpose = 'Operation'
              and outcome = 'Succeeded'
              and (charged_on is null or charged_on = ${day}::date)
          ) < ${DAILY_CREDITS}
        `;

        if (admitted.length > 0) return true;

        yield* Effect.logWarning("The day's test credits are all paid");

        return false;
      });

      const isUsed = (payer: string, sequence: bigint) =>
        sql`
          select from sponsored_envelope
          where network = ${network}
            and payer = ${payer}
            and (
              outcome is null
              or (sequence = ${sequence} and outcome <> 'Expired')
            )
        `.pipe(Effect.map((found) => found.length > 0));

      return {
        request: Effect.fn("journaledRequest")(function* (
          request: RequestIdentity,
        ) {
          const bound = yield* boundRequest(request);

          if (Option.isNone(bound)) return Option.none<JournaledEnvelope>();

          const [latest] = yield* rows(
            Envelope,
            sql`
              select hash, purpose, outcome, ledger
              from sponsored_envelope
              where network = ${network}
                and account = ${request.account}
                and request_id = ${request.requestId}
              order by position desc
              limit 1
            `,
          );

          return Option.fromNullishOr(latest);
        }, available("the request lookup")),

        claim: Effect.fn("claimPayer")(
          function* (claim: Claim, lifetime: Duration.Duration) {
            const claimed = yield* sql`
            insert into payer_claim (network, payer, holder, held_until)
            values (
              ${network},
              ${claim.payer},
              ${claim.holder},
              now() + ${Duration.toSeconds(lifetime)}::int * interval '1 second'
            )
            on conflict (network, payer) do update
              set holder = excluded.holder, held_until = excluded.held_until
              where payer_claim.held_until <= now()
            returning holder
          `;

            return claimed.length > 0 ? Option.some(claim) : Option.none();
          },
          available("the payer claim"),
          bounded("the payer claim"),
        ),

        release: (claim: Claim) =>
          sql`
            delete from payer_claim
            where network = ${network}
              and payer = ${claim.payer}
              and holder = ${claim.holder}
          `.pipe(available("the payer release"), bounded("the payer release")),

        outstanding: (payer: string) =>
          rows(
            OutstandingEnvelope,
            sql`
              select hash, purpose, outcome, ledger, account,
                request_id as "requestId", payer, sequence, sealed
              from sponsored_envelope
              where network = ${network} and payer = ${payer} and sealed is not null
              order by position
            `,
          ).pipe(available("the outstanding envelopes")),

        isOverdue: (payer: string, now: bigint) =>
          sql`
            select from sponsored_envelope
            where network = ${network}
              and payer = ${payer}
              and outcome is null
              and valid_until < ${now}
          `.pipe(
            Effect.map((found) => found.length > 0),
            available("the overdue envelopes"),
          ),

        budget: (day: string) =>
          feeTotals(day).pipe(
            Effect.map(
              (totals) =>
                ({ day, limit: dailyLimit, ...totals }) satisfies FeeBudget,
            ),
            available("the fee budget"),
          ),

        hasHeadroom: Effect.fn("hasHeadroom")(function* (
          day: string,
          fee: bigint,
        ) {
          const { charged, reserved, paused } = yield* feeTotals(day);

          if (paused) return false;

          return (
            charged + reserved + fee <= dailyLimit ||
            (yield* sql.withTransaction(
              Effect.andThen(lockBudget, admitsFee(day, fee)),
            ))
          );
        }, available("the fee headroom")),

        admitsCredit: (claim: Claim, day: string) =>
          admitsCredit(claim, day).pipe(available("the credit count")),

        isPaused: (capability: Capability) =>
          isPaused(capability).pipe(available("the pause lookup")),

        setPaused: (capability: Capability, paused: boolean) =>
          sql
            .withTransaction(
              lockBudget.pipe(
                Effect.andThen(
                  paused
                    ? sql`
                        insert into capability_pause (network, capability)
                        values (${network}, ${capability})
                        on conflict (network, capability) do nothing
                      `
                    : sql`
                        delete from capability_pause
                        where network = ${network} and capability = ${capability}
                      `,
                ),
              ),
            )
            .pipe(Effect.asVoid, available("the pause")),

        reserve: <E, SealE>(
          claim: Claim,
          day: string,
          request: RequestIdentity,
          envelope: ReservedEnvelope,
          alongside: Effect.Effect<void, E, SqlClient>,
          signAndSeal: Effect.Effect<SignedEnvelope, SealE>,
        ) => {
          const reservation = Effect.gen(function* () {
            yield* sql`select set_config('lock_timeout', ${LOCK_WAIT}, true)`;

            const surrendered = yield* sql`
              delete from payer_claim
              where network = ${network}
                and payer = ${claim.payer}
                and holder = ${claim.holder}
              returning holder
            `;

            if (
              surrendered.length === 0 ||
              (yield* isUsed(claim.payer, envelope.sequence))
            ) {
              return Reservation.Superseded();
            }

            yield* lockBudget;

            if (yield* isPaused(claim.capability)) return Reservation.Paused();

            if (
              !(yield* admitsCredit(claim, day)) ||
              !(yield* admitsFee(day, envelope.fee))
            ) {
              return Reservation.Exhausted();
            }

            if (Option.isNone(yield* boundRequest(request))) {
              yield* sql`
                insert into sponsored_request ${sql.insert({
                  network,
                  account: request.account,
                  request_id: request.requestId,
                  intent_hash: request.intentHash,
                  nonce: Option.getOrNull(request.nonce),
                })}
              `;
            }

            yield* alongside.pipe(Effect.provideService(SqlClient, sql));

            const { envelope: signed, sealed } = yield* signAndSeal;

            yield* sql`
              insert into sponsored_envelope ${sql.insert({
                hash: envelope.hash,
                network,
                account: request.account,
                request_id: request.requestId,
                purpose: envelope.purpose,
                payer: claim.payer,
                sequence: envelope.sequence,
                fee: envelope.fee,
                valid_until: envelope.validUntil,
                sealed,
              })}
            `;

            return Reservation.Reserved({ envelope: signed });
          }).pipe(available("the reservation"));

          return sql.withTransaction(reservation).pipe(unlessUnconfirmed);
        },

        settle: Effect.fn("settleEnvelope")(function* (
          status: SubmissionStatus,
          day: string,
        ) {
          const settlement = settlementOf(status);

          if (!settlement) return;

          const { hash, outcome, ledger, charged } = settlement;

          yield* sql`
            update sponsored_envelope
            set outcome = ${outcome},
              ledger = ${ledger},
              charged = ${charged},
              charged_on = ${charged === null ? null : day}::date,
              sealed = case
                when ${outcome === "Expired" || charged !== null} then null
                else sealed
              end
            where hash = ${hash}
              and sealed is not null
              and (outcome is null or outcome = ${outcome})
          `;
        }, available("the settlement")),
      };
    }),
  },
) {
  static readonly layer = (dailyLimit: bigint) =>
    Layer.effect(Journal, Journal.make(dailyLimit));
}

function settlementOf(status: SubmissionStatus) {
  return SubmissionStatus.$match(status, {
    Succeeded: included,
    Failed: included,
    Expired: ({ hash, _tag }) => ({
      hash,
      outcome: _tag,
      ledger: null,
      charged: null,
    }),
    Pending: () => undefined,
    Duplicate: () => undefined,
    Uncertain: () => undefined,
  });
}

function included({
  _tag,
  hash,
  ledger,
  charge,
}: Extract<SubmissionStatus, { readonly charge: NetworkCharge }>) {
  return {
    hash,
    outcome: _tag,
    ledger,
    charged: NetworkCharge.$is("Charged")(charge) ? charge.stroops : null,
  };
}

function unlessUnconfirmed<A, E, R>(reserved: Effect.Effect<A, E, R>) {
  return Effect.catchIf(
    reserved,
    (error): error is E & SqlError => isSqlError(error),
    () => Effect.succeed(Reservation.Unconfirmed()),
  );
}

export function available(operation: string) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.catchIf(
      effect,
      (error): error is E & (SqlError | Schema.SchemaError) =>
        isSqlError(error) || Schema.isSchemaError(error),
      () => Effect.fail(new JournalUnavailable({ operation })),
    );
}

export function bounded(operation: string) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.interruptible(effect).pipe(
      Effect.timeoutOrElse({
        duration: STATEMENT_LIMIT,
        orElse: () => Effect.fail(new JournalUnavailable({ operation })),
      }),
    );
}
