import type {
  AccountRejected,
  CreationNotFound,
  CreationRejected,
  LedgerUnavailable,
  ReleaseRejected,
  SubmissionFault,
  SubmissionRejected,
  TradeRejected,
} from "@delfos/account/errors";
import type { CryptoError } from "effect/crypto/CryptoError";
import { Effect, Match, type Schema } from "effect";

import { SponsorshipAnswer } from "./answer.ts";
import type {
  EnvelopeUnreadable,
  JournalUnavailable,
  PayerUnfunded,
  RequestRejected,
  SponsorshipRejected,
  TicketLapsed,
} from "./errors.ts";
import { RETRY_SECONDS, SponsorshipOutcome } from "./relayer.ts";

const {
  Busy,
  Expired,
  Failed,
  Pending,
  Refused,
  Rejected,
  Settled,
  Unavailable,
} = SponsorshipAnswer.cases;

export type SubmitFailure =
  | AccountRejected
  | CreationNotFound
  | CreationRejected
  | CryptoError
  | EnvelopeUnreadable
  | JournalUnavailable
  | LedgerUnavailable
  | PayerUnfunded
  | ReleaseRejected
  | RequestRejected
  | Schema.SchemaError
  | SponsorshipRejected
  | SubmissionRejected
  | TicketLapsed
  | TradeRejected;

export const busy = Busy.make({ retryAfterSeconds: RETRY_SECONDS });

export const isUnsent = SponsorshipAnswer.isAnyOf([
  "Busy",
  "Expired",
  "Refused",
  "Unavailable",
  "Rejected",
]);

export const answerOutcome = SponsorshipOutcome.$match({
  Succeeded: ({ hash, ledger }): SponsorshipAnswer =>
    Settled.make({ hash, ledger }),
  Failed: ({ hash, ledger }) => Failed.make({ hash, ledger }),
  Expired: () => Expired.make({}),
  Pending: ({ hash, purpose }) =>
    purpose === "Operation" ? Pending.make({ hash }) : busy,
  Uncertain: ({ hash, purpose, rejection }) =>
    purpose === "Operation" ? Pending.make(rejection ? {} : { hash }) : busy,
  Busy: () => busy,
  Exhausted: () => Unavailable.make({}),
  Paused: () => Unavailable.make({}),
});

export const answerFailure = (
  failure: SubmitFailure,
): Effect.Effect<SponsorshipAnswer> =>
  Match.value(failure).pipe(
    Match.tagsExhaustive({
      SubmissionRejected: ({ reason }) => answerRejection(reason),
      SponsorshipRejected: ({ reason }) =>
        Effect.succeed(Rejected.make({ reason })),
      RequestRejected: ({ reason }) =>
        Effect.succeed(Rejected.make({ reason })),
      TradeRejected: () => Effect.succeed(Refused.make({})),
      TicketLapsed: () => Effect.succeed(busy),
      AccountRejected: () =>
        Effect.succeed(Rejected.make({ reason: "account" })),
      CreationRejected: () =>
        Effect.succeed(Rejected.make({ reason: "account" })),
      SchemaError: () => Effect.succeed(Rejected.make({ reason: "schema" })),
      CryptoError: ({ _tag }) => unavailable(_tag),
      CreationNotFound: ({ _tag }) => unavailable(_tag),
      ReleaseRejected: ({ _tag }) => unavailable(_tag),
      LedgerUnavailable: ({ _tag }) => unavailable(_tag),
      JournalUnavailable: ({ _tag }) => unavailable(_tag),
      EnvelopeUnreadable: ({ _tag }) => unavailable(_tag),
      PayerUnfunded: ({ _tag }) => unavailable(_tag),
    }),
  );

const answerRejection = (
  reason: SubmissionFault,
): Effect.Effect<SponsorshipAnswer> =>
  Match.value(reason).pipe(
    Match.whenOr("quote", "authorization", () =>
      Effect.succeed(Expired.make({})),
    ),
    Match.whenOr("simulation", "exists", () =>
      Effect.succeed(Refused.make({})),
    ),
    Match.whenOr("assertion", "terms", (fault) =>
      Effect.succeed(Rejected.make({ reason: fault })),
    ),
    Match.whenOr("fee", "envelope", "inventory", (fault) =>
      unavailable(`SubmissionRejected: ${fault}`),
    ),
    Match.exhaustive,
  );

export const unavailable = (failure: string) =>
  Effect.logError("Sponsorship is unavailable").pipe(
    Effect.annotateLogs({ failure }),
    Effect.as(Unavailable.make({})),
  );
