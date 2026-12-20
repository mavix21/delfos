import { Ledger } from "@delfos/account/ledger";
import {
  FEE_CEILINGS,
  type SubmissionConfig,
  SubmissionRequest,
} from "@delfos/account/sponsored-operation";
import { ContractId } from "@delfos/account/release";
import { Submission } from "@delfos/account/submission";
import { offerTrade, type TradeOrder } from "@delfos/account/trade";
import { Clock, Context, Effect, Layer, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";

import { SponsorshipAnswer } from "./answer.ts";
import {
  answerFailure,
  answerOutcome,
  busy,
  isUnsent,
  unavailable,
} from "./answering.ts";
import { NotAdmitted } from "./errors.ts";
import { network } from "./journal.ts";
import { Onboarding } from "./onboarding.ts";
import { issueQuote } from "./quote-record.ts";
import { Relayer, type SponsorshipRequest } from "./relayer.ts";
import { type Lane, SponsorQueue } from "./sponsor-queue.ts";

const { Expired, Pending, Quoted, Refused, Rejected, Unavailable } =
  SponsorshipAnswer.cases;

const { AccountCreation, TreasuryPayment } = SubmissionRequest.cases;

export interface QuoteRequest {
  readonly requestId: string;
  readonly account: typeof ContractId.Type;
  readonly order: TradeOrder;
}

export interface FundingJob {
  readonly requestId: string;
  readonly account: string;
}

export class Sponsorship extends Context.Service<Sponsorship>()(
  "@delfos/relayer/Sponsorship",
  {
    make: Effect.fn("makeSponsorship")(function* (release: {
      readonly sponsor: SubmissionConfig["release"]["sponsor"];
    }) {
      const relayer = yield* Relayer;
      const queue = yield* SponsorQueue;
      const onboarding = yield* Onboarding;
      const submission = yield* Submission;
      const ledger = yield* Ledger;

      const inLine = Effect.fn("inLine")(
        function* (
          request: SponsorshipRequest,
          lane: Lane,
          expiresAt: Option.Option<bigint>,
        ) {
          const { account } = yield* submission.identify(request.submission);
          const ticket = { account, requestId: request.requestId, lane };

          const attempt = relayer
            .submit(request, queue.hold(ticket))
            .pipe(Effect.map(answerOutcome), Effect.catch(answerFailure));

          if (Option.isSome(yield* relayer.find(request))) {
            return yield* attempt;
          }

          const waited = Effect.gen(function* () {
            if (!(yield* queue.join(ticket))) return busy;

            while (!(yield* hasPassed(expiresAt))) {
              const turn = yield* queue.turn(ticket);

              if (Option.isNone(turn)) return busy;

              if (turn.value.ahead === 0n) {
                const answer = yield* attempt;

                if (!SponsorshipAnswer.guards.Busy(answer)) return answer;
              }

              yield* Effect.sleep("1 second");
            }

            return Expired.make({});
          });

          const answer = yield* waited.pipe(
            Effect.catchTag("JournalUnavailable", ({ _tag }) =>
              unavailable(_tag),
            ),
            Effect.onInterrupt(() => Effect.ignore(queue.leave(ticket))),
          );

          if (!isUnsent(answer)) {
            yield* Effect.ignore(queue.leave(ticket));

            return answer;
          }

          yield* queue.leave(ticket);

          return Option.match(yield* relayer.find(request), {
            onNone: () => answer,
            onSome: answerOutcome,
          });
        },
        Effect.catchTag("JournalUnavailable", () =>
          Effect.succeed(Pending.make({})),
        ),
      );

      return {
        quote: Effect.fn("quote")(
          function* ({ requestId, account, order }: QuoteRequest) {
            const creation = yield* onboarding.creation(account);

            if (Option.isNone(creation)) {
              return Rejected.make({ reason: "account" });
            }

            if (yield* queue.isFull("trade")) return busy;

            const capacity = yield* relayer.sponsorCapacity(FEE_CEILINGS.Trade);

            if (capacity === "Busy") return busy;

            if (capacity !== "Open") return Unavailable.make({});

            const { intent, fee } = yield* offerTrade(release, order).pipe(
              Effect.provideService(Ledger, ledger),
            );

            return Quoted.make({
              intent,
              fee,
              record: yield* issueQuote({
                requestId,
                creation: creation.value,
                quote: { network, account, ...intent },
              }),
            });
          },
          Effect.catchTags({
            TradeRejected: () => Effect.succeed(Refused.make({})),
            OnboardingClosed: () => Effect.succeed(Unavailable.make({})),
          }),
        ),

        trade: (request: SponsorshipRequest, expiresAt: bigint) =>
          inLine(request, "trade", Option.some(expiresAt)),

        create: Effect.fn("create")(function* (registrationId: string) {
          const passkey = yield* onboarding.registration(registrationId);

          if (Option.isNone(passkey)) {
            return yield* new NotAdmitted({ record: "registration" });
          }

          return yield* inLine(
            yield* requestFor(
              registrationId,
              AccountCreation.make(passkey.value),
            ),
            "creation",
            Option.none(),
          );
        }),

        fund: Effect.fn("fund")(function* <E = never>(
          { requestId, account }: FundingJob,
          alongside: Effect.Effect<void, E, SqlClient> = Effect.void,
        ) {
          const creation = yield* onboarding.creation(account);

          if (Option.isNone(creation)) {
            return yield* new NotAdmitted({ record: "creation" });
          }

          return yield* relayer.submit(
            yield* requestFor(
              requestId,
              TreasuryPayment.make({ creation: creation.value }),
            ),
            alongside,
          );
        }),
      };
    }),
  },
) {
  static readonly layer = (release: {
    readonly sponsor: SubmissionConfig["release"]["sponsor"];
  }) => Layer.effect(Sponsorship, Sponsorship.make(release));
}

export const requestFor = (requestId: string, submission: SubmissionRequest) =>
  Schema.encodeEffect(SubmissionRequest)(submission).pipe(
    Effect.orDie,
    Effect.map((encoded) => ({ requestId, submission: encoded })),
  );

const hasPassed = (expiresAt: Option.Option<bigint>) =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    Option.exists(expiresAt, (deadline) => BigInt(now) >= deadline * 1_000n),
  );
