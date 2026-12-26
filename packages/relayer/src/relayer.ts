import { Ledger } from "@delfos/account/ledger";
import type {
  SubmissionConfig,
  SubmissionRequest,
} from "@delfos/account/sponsored-operation";
import { Submission, SubmissionStatus } from "@delfos/account/submission";
import { tradeIn } from "@delfos/account/trade";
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
} from "effect";
import { RequestId } from "./answer.ts";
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

export const RETRY_SECONDS = 5;

export interface RelayerConfig {
  readonly submission: typeof SubmissionConfig.Encoded;
  readonly keys: PayerKeys;
  readonly envelopeKey: Redacted.Redacted;
  readonly dailyFeeBudget: bigint;
}

export interface SponsorshipRequest {
  readonly requestId: string;
  readonly submission: typeof SubmissionRequest.Encoded;
}

export type SponsorshipOutcome = Data.TaggedEnum<{
  Succeeded: { readonly hash: string; readonly ledger: number };
  Failed: { readonly hash: string; readonly ledger: number };
  Expired: { readonly hash: string };
  Pending: { readonly hash: string; readonly purpose: Purpose };
  Uncertain: {
    readonly hash: string;
    readonly purpose: Purpose;
    readonly rejection?: string;
  };
  Busy: { readonly retryAfterSeconds: number };
  Exhausted: {};
  Paused: {};
}>;

export const SponsorshipOutcome = Data.taggedEnum<SponsorshipOutcome>();

export type Capacity = "Open" | "Uncertain" | "Exhausted" | "Paused";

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
        otherwise: Effect.Effect<A, E, R>,
        work: (claim: Claim) => Effect.Effect<A, E, R>,
      ) =>
        Effect.acquireUseRelease(
          Effect.suspend(() => {
            const claim = {
              payer,
              capability: payers.capabilityOf(payer),
              holder: crypto.randomUUID(),
            };

            return journal
              .claim(claim, CLAIM_LIFETIME)
              .pipe(
                Effect.tapError(() => Effect.ignore(journal.release(claim))),
              );
          }),
          Option.match({
            onNone: () => otherwise,
            onSome: (claim) =>
              work(claim).pipe(
                Effect.timeoutOption(WORK_LIMIT),
                Effect.flatMap(
                  Option.match({
                    onNone: () => otherwise,
                    onSome: Effect.succeed,
                  }),
                ),
              ),
          }),
          Option.match({
            onNone: () => Effect.void,
            onSome: (claim) => Effect.ignore(journal.release(claim)),
          }),
        );

      const unseal = (outstanding: OutstandingEnvelope) =>
        vault.open(
          { ...outstanding, network: Networks.TESTNET },
          outstanding.sealed,
        );

      const recoverEnvelope = Effect.fn("recoverEnvelope")(function* (
        outstanding: OutstandingEnvelope,
      ) {
        const envelope = yield* unseal(outstanding);

        const observed = yield* submission.reconcile(envelope);

        return yield* settle(
          SubmissionStatus.$is("Pending")(observed) &&
            Option.isNone(outstanding.outcome)
            ? yield* submission.send(envelope)
            : observed,
        );
      });

      const checkEnvelopes = Effect.fn("checkEnvelopes")(function* <E, R>(
        payer: string,
        check: (
          outstanding: OutstandingEnvelope,
        ) => Effect.Effect<SubmissionStatus, E, R>,
      ) {
        return yield* Effect.forEach(
          yield* journal.outstanding(payer),
          (outstanding) =>
            check(outstanding).pipe(
              Effect.map((status) => ({ outstanding, status })),
            ),
        );
      });

      const recoverPayer = (payer: string) =>
        checkEnvelopes(payer, recoverEnvelope);

      const observePayer = (payer: string) =>
        checkEnvelopes(payer, (outstanding) =>
          Effect.flatMap(unseal(outstanding), submission.reconcile),
        );

      const advance = Effect.fn("advance")(function* <E>(
        claim: Claim,
        request: RequestIdentity,
        submitted: typeof SubmissionRequest.Encoded,
        alongside: Effect.Effect<void, E, SqlClient>,
      ) {
        const recovered = yield* recoverPayer(claim.payer);

        const held = recovered.find(isHeld);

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

        if (yield* journal.isPaused(claim.capability)) {
          return SponsorshipOutcome.Paused();
        }

        if (!(yield* journal.admitsCredit(claim, yield* today))) {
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
          Paused: () => Effect.succeed(SponsorshipOutcome.Paused()),
          Unconfirmed: () =>
            Effect.succeed(
              SponsorshipOutcome.Uncertain({
                hash: approved.hash,
                purpose: approved._tag,
              }),
            ),
          Reserved: ({ envelope }) =>
            submission.send(envelope).pipe(
              Effect.catchTag("LedgerUnavailable", () =>
                Effect.succeed(
                  SubmissionStatus.Uncertain({ hash: approved.hash }),
                ),
              ),
              Effect.tap((status) => Effect.ignore(settle(status))),
              Effect.map((status) => outcomeOf(status, approved._tag)),
            ),
        });
      });

      const requestOf = Effect.fn("requestOf")(function* ({
        requestId,
        submission: submitted,
      }: SponsorshipRequest) {
        return {
          requestId: yield* Schema.decodeEffect(RequestId)(requestId),
          ...(yield* submission.identify(submitted)),
        };
      });

      const submit = Effect.fn("submit")(function* <E = never>(
        sponsorship: SponsorshipRequest,
        alongside: Effect.Effect<void, E, SqlClient> = Effect.void,
      ) {
        const request = yield* requestOf(sponsorship);
        const journaled = yield* journal.request(request);
        const answered = answerOf(request, journaled);

        if (Option.isSome(answered)) return answered.value;

        const openEnvelope = journal.request(request).pipe(
          Effect.orElseSucceed(() => journaled),
          Effect.map(Option.flatMap(openOutcome)),
        );

        return yield* withClaim(
          request.payer,
          Effect.map(
            openEnvelope,
            Option.getOrElse(() => busy),
          ),
          (claim) => advance(claim, request, sponsorship.submission, alongside),
        ).pipe(
          Effect.catch((failure) =>
            Effect.flatMap(
              openEnvelope,
              Option.match({
                onNone: () => Effect.fail(failure),
                onSome: Effect.succeed,
              }),
            ),
          ),
        );
      });

      const find = Effect.fn("find")(function* (
        sponsorship: SponsorshipRequest,
      ) {
        const request = yield* requestOf(sponsorship);
        const journaled = yield* journal.request(request);

        return Option.orElse(answerOf(request, journaled), () =>
          Option.flatMap(journaled, openOutcome),
        );
      });

      const unsettledTrade = Effect.fn("unsettledTrade")(function* (
        account: string,
      ) {
        const envelopes = yield* journal.outstanding(payers.sponsor);

        const open = envelopes.find(
          (envelope) =>
            envelope.account === account && Option.isNone(envelope.outcome),
        );

        if (!open) return Option.none();

        const envelope = yield* unseal(open);
        const intent = tradeIn(envelope);

        if (Option.isNone(intent)) return Option.none();

        return isConclusive(yield* submission.reconcile(envelope))
          ? Option.none()
          : Option.some({ hash: open.hash, intent: intent.value });
      });

      const capacity = Effect.fn("capacity")(function* (
        payer: string,
        fee: bigint,
      ) {
        const now = yield* Clock.currentTimeMillis;

        if (yield* journal.isOverdue(payer, BigInt(Math.floor(now / 1_000)))) {
          const recovered = yield* withClaim(payer, observePayer(payer), () =>
            recoverPayer(payer),
          );

          if (recovered.some(isHeld)) return "Uncertain" satisfies Capacity;
        }

        if (!(yield* journal.hasHeadroom(yield* today, fee))) {
          return "Exhausted" satisfies Capacity;
        }

        return (yield* journal.isPaused(payers.capabilityOf(payer)))
          ? ("Paused" satisfies Capacity)
          : ("Open" satisfies Capacity);
      });

      const recover = Effect.gen(function* () {
        const recoveries = yield* Effect.forEach(
          payers.all,
          (payer) =>
            Effect.result(
              withClaim(payer, Effect.succeed([]), () => recoverPayer(payer)),
            ),
          { concurrency: "unbounded" },
        );

        const statuses = yield* Effect.forEach(recoveries, Effect.fromResult);

        return statuses.flat().map(({ status }) => status);
      });

      return {
        submit,
        find,
        unsettledTrade,
        recover,
        sponsorCapacity: (fee: bigint) => capacity(payers.sponsor, fee),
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

interface Recovered {
  readonly outstanding: OutstandingEnvelope;
  readonly status: SubmissionStatus;
}

function isHeld({ outstanding, status }: Recovered) {
  return Option.isNone(outstanding.outcome) && !isConclusive(status);
}

function openOutcome({ hash, purpose, outcome }: JournaledEnvelope) {
  return Option.isNone(outcome)
    ? Option.some(SponsorshipOutcome.Pending({ hash, purpose }))
    : Option.none();
}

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
    Uncertain: (uncertain) =>
      SponsorshipOutcome.Uncertain({ ...uncertain, purpose }),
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

    if (purpose !== "Operation") return yield* Option.none();

    const settled = yield* outcome;

    if (settled !== "Succeeded" && Option.isNone(nonce)) {
      return yield* Option.none();
    }

    return settled === "Expired"
      ? SponsorshipOutcome.Expired({ hash })
      : SponsorshipOutcome[settled]({ hash, ledger: yield* ledger });
  });
}
