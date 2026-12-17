import { Ledger } from "@delfos/account/ledger";
import type {
  SubmissionConfig,
  SubmissionRequest,
} from "@delfos/account/sponsored-operation";
import { Submission, SubmissionStatus } from "@delfos/account/submission";
import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  type Redacted,
  Schema,
  SchemaTransformation,
} from "effect";
import type { SqlClient } from "effect/sql/SqlClient";
import { Networks } from "@stellar/stellar-sdk";

import { EnvelopeVault } from "./envelope-vault.ts";
import { PayerUnfunded } from "./errors.ts";
import {
  type Claim,
  Journal,
  type JournaledEnvelope,
  type OutstandingEnvelope,
  type Purpose,
  type RequestIdentity,
  Reservation,
} from "./journal.ts";
import { Payers, type PayerKeys } from "./payers.ts";

const CLAIM_LIFETIME = Duration.seconds(30);

const WORK_LIMIT = Duration.seconds(20);

const RETRY_SECONDS = 5;

export interface RelayerConfig {
  readonly submission: typeof SubmissionConfig.Encoded;
  readonly keys: PayerKeys;
  readonly envelopeKey: Redacted.Redacted;
  readonly dailyFeeBudget: bigint;
}

const RequestId = Schema.String.check(Schema.isUUID()).pipe(
  Schema.decode(SchemaTransformation.toLowerCase()),
);

export interface SponsorshipRequest {
  readonly requestId: string;
  readonly submission: typeof SubmissionRequest.Encoded;
}

export type SponsorshipOutcome = Data.TaggedEnum<{
  Succeeded: { readonly hash: string; readonly ledger: number };
  Failed: { readonly hash: string; readonly ledger: number };
  Expired: { readonly hash: string };
  Pending: { readonly hash: string; readonly purpose: Purpose };
  Uncertain: { readonly hash: string; readonly purpose: Purpose };
  Busy: { readonly retryAfterSeconds: number };
  Exhausted: {};
}>;

export const SponsorshipOutcome = Data.taggedEnum<SponsorshipOutcome>();

const busy = SponsorshipOutcome.Busy({ retryAfterSeconds: RETRY_SECONDS });

export class Relayer extends Context.Service<Relayer>()(
  "@delfos/relayer/Relayer",
  {
    make: Effect.gen(function* () {
      const ledger = yield* Ledger;
      const submission = yield* Submission;
      const payers = yield* Payers;
      const vault = yield* EnvelopeVault;
      const journal = yield* Journal;

      const settle = Effect.fn("settle")(function* (status: SubmissionStatus) {
        if (SubmissionStatus.$is("Uncertain")(status) && status.rejection) {
          yield* Effect.logWarning(
            "The network rejected a sponsored send",
          ).pipe(
            Effect.annotateLogs({
              hash: status.hash,
              rejection: status.rejection,
            }),
          );
        }

        yield* journal.settle(status, yield* today);

        return status;
      });

      const withClaim = <A, E, R>(
        payer: string,
        whileClaimed: A,
        work: (claim: Claim) => Effect.Effect<A, E, R>,
      ) =>
        Effect.acquireUseRelease(
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;

            return yield* journal.claim(
              { payer, holder: crypto.randomUUID() },
              new Date(now),
              new Date(now + Duration.toMillis(CLAIM_LIFETIME)),
            );
          }),
          Option.match({
            onNone: () => Effect.succeed(whileClaimed),
            onSome: (claim) =>
              work(claim).pipe(
                Effect.timeoutOption(WORK_LIMIT),
                Effect.map(Option.getOrElse(() => whileClaimed)),
              ),
          }),
          Option.match({
            onNone: () => Effect.void,
            onSome: (claim) => Effect.ignore(journal.release(claim)),
          }),
        );

      const recoverEnvelope = Effect.fn("recoverEnvelope")(function* (
        outstanding: OutstandingEnvelope,
      ) {
        const envelope = yield* vault.open(
          { ...outstanding, network: Networks.TESTNET },
          outstanding.sealed,
        );

        const observed = yield* submission.reconcile(envelope);

        return yield* settle(
          SubmissionStatus.$is("Pending")(observed) &&
            Option.isNone(outstanding.outcome)
            ? yield* submission.send(envelope)
            : observed,
        );
      });

      const recoverPayer = Effect.fn("recoverPayer")(function* (payer: string) {
        return yield* Effect.forEach(
          yield* journal.outstanding(payer),
          (outstanding) =>
            recoverEnvelope(outstanding).pipe(
              Effect.map((status) => ({ outstanding, status })),
            ),
        );
      });

      const advance = Effect.fn("advance")(function* <E>(
        claim: Claim,
        request: RequestIdentity,
        submitted: typeof SubmissionRequest.Encoded,
        alongside: Effect.Effect<void, E, SqlClient>,
      ) {
        const recovered = yield* recoverPayer(claim.payer);

        const held = recovered.find(
          ({ outstanding, status }) =>
            Option.isNone(outstanding.outcome) && !isConclusive(status),
        );

        if (held) {
          return held.outstanding.account === request.account &&
            held.outstanding.requestId === request.requestId
            ? outcomeOf(held.status, held.outstanding.purpose)
            : busy;
        }

        const answered = answerOf(request, yield* journal.request(request));

        if (Option.isSome(answered)) return answered.value;

        if ((yield* journal.budget(yield* today)).paused) {
          return SponsorshipOutcome.Exhausted();
        }

        const payer = yield* ledger.payerSequence(claim.payer);

        if (Option.isNone(payer)) {
          return yield* new PayerUnfunded({ payer: claim.payer });
        }

        const sequence = payer.value.sequence + 1n;
        const proposal = yield* submission.assemble(submitted, sequence);

        const approved = yield* submission.approve(
          submitted,
          sequence,
          proposal,
        );

        const signAndSeal = payers
          .sign(approved.payer, approved.transaction)
          .pipe(
            Effect.flatMap((envelope) =>
              vault
                .seal(
                  { ...approved, network: Networks.TESTNET, sequence },
                  envelope,
                )
                .pipe(Effect.map((sealed) => ({ envelope, sealed }))),
            ),
          );

        const reservation = yield* journal.reserve(
          claim,
          yield* today,
          request,
          { ...approved, purpose: approved._tag, sequence },
          alongside,
          signAndSeal,
        );

        return yield* Reservation.$match(reservation, {
          Superseded: () => Effect.succeed(busy),
          Exhausted: () => Effect.succeed(SponsorshipOutcome.Exhausted()),
          Reserved: ({ envelope }) =>
            submission.send(envelope).pipe(
              Effect.catchTag("LedgerUnavailable", () =>
                Effect.succeed(
                  SubmissionStatus.Uncertain({ hash: approved.hash }),
                ),
              ),
              Effect.flatMap(settle),
              Effect.map((status) => outcomeOf(status, approved._tag)),
            ),
        });
      });

      const submit = Effect.fn("submit")(function* <E = never>(
        { requestId, submission: submitted }: SponsorshipRequest,
        alongside: Effect.Effect<void, E, SqlClient> = Effect.void,
      ) {
        const identity = yield* submission.identify(submitted);

        const request = {
          requestId: yield* Schema.decodeEffect(RequestId)(requestId),
          ...identity,
        };

        const journaled = yield* journal.request(request);
        const answered = answerOf(request, journaled);

        if (Option.isSome(answered)) return answered.value;

        return yield* withClaim(
          identity.payer,
          Option.match(journaled, {
            onNone: () => busy,
            onSome: ({ hash, purpose, outcome }) =>
              Option.isNone(outcome)
                ? SponsorshipOutcome.Pending({ hash, purpose })
                : busy,
          }),
          (claim) => advance(claim, request, submitted, alongside),
        );
      });

      const recover = Effect.gen(function* () {
        const recoveries = yield* Effect.forEach(
          payers.all,
          (payer) =>
            Effect.result(withClaim(payer, [], () => recoverPayer(payer))),
          { concurrency: "unbounded" },
        );

        const statuses = yield* Effect.forEach(recoveries, Effect.fromResult);

        return statuses.flat().map(({ status }) => status);
      });

      return {
        submit,
        recover,
        budget: today.pipe(Effect.flatMap(journal.budget)),
      };
    }),
  },
) {
  static readonly layer = ({
    submission,
    keys,
    envelopeKey,
    dailyFeeBudget,
  }: RelayerConfig) =>
    Layer.effect(Relayer, Relayer.make).pipe(
      Layer.provide([
        Submission.layer(submission),
        Payers.layer(submission, keys),
        EnvelopeVault.layer(envelopeKey),
        Journal.layer(dailyFeeBudget),
      ]),
    );
}

const today = Effect.map(Clock.currentTimeMillis, (now) =>
  new Date(now).toISOString().slice(0, 10),
);

function isConclusive(status: SubmissionStatus) {
  return SubmissionStatus.$match(status, {
    Succeeded: () => true,
    Failed: () => true,
    Expired: () => true,
    Pending: () => false,
    Duplicate: () => false,
    Uncertain: () => false,
  });
}

function outcomeOf(
  status: SubmissionStatus,
  purpose: Purpose,
): SponsorshipOutcome {
  const { hash } = status;

  return SubmissionStatus.$match(status, {
    Succeeded: ({ ledger }) =>
      includedOutcome("Succeeded", hash, ledger, purpose),
    Failed: ({ ledger }) => includedOutcome("Failed", hash, ledger, purpose),
    Expired: () => SponsorshipOutcome.Expired({ hash }),
    Pending: () => SponsorshipOutcome.Pending({ hash, purpose }),
    Duplicate: () => SponsorshipOutcome.Pending({ hash, purpose }),
    Uncertain: () => SponsorshipOutcome.Uncertain({ hash, purpose }),
  });
}

function includedOutcome(
  outcome: "Succeeded" | "Failed",
  hash: string,
  ledger: number,
  purpose: Purpose,
) {
  return purpose === "Operation"
    ? SponsorshipOutcome[outcome]({ hash, ledger })
    : SponsorshipOutcome.Pending({ hash, purpose });
}

function answerOf(
  { nonce }: RequestIdentity,
  journaled: Option.Option<JournaledEnvelope>,
) {
  return Option.gen(function* () {
    const { hash, purpose, outcome, ledger } = yield* journaled;
    const included = yield* ledger;
    const settled = yield* outcome;

    return purpose === "Operation" &&
      (settled === "Succeeded" ||
        (settled === "Failed" && Option.isSome(nonce)))
      ? SponsorshipOutcome[settled]({ hash, ledger: included })
      : yield* Option.none();
  });
}
