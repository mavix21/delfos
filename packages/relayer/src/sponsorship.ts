import { CreationClaim } from "@delfos/account/credential";
import { Ledger } from "@delfos/account/ledger";
import {
  FEE_CEILINGS,
  type SubmissionConfig,
  SubmissionRequest,
} from "@delfos/account/sponsored-operation";
import { Submission } from "@delfos/account/submission";
import { offerTrade } from "@delfos/account/trade";
import { Clock, Context, Effect, Fiber, Layer, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";

import { type Credit, type QuoteBody, SponsorshipAnswer } from "./answer.ts";
import {
  answerFailure,
  answerOutcome,
  busy,
  isUnsent,
  unavailable,
} from "./answering.ts";
import {
  type JournalUnavailable,
  NotAdmitted,
  TicketLapsed,
} from "./errors.ts";
import { network } from "./journal.ts";
import { Onboarding } from "./onboarding.ts";
import { issueQuote } from "./quote-record.ts";
import { Relayer, type SponsorshipRequest } from "./relayer.ts";
import { type Lane, SponsorQueue, type Ticket } from "./sponsor-queue.ts";

const {
  Expired,
  Owner,
  Pending,
  Quoted,
  Refused,
  Rejected,
  Unavailable,
  Unsettled,
} = SponsorshipAnswer.cases;

const maybeSent = Pending.make({});

const isSame = Schema.toEquivalence(CreationClaim);

const isFinal = SponsorshipAnswer.isAnyOf(["Settled", "Failed", "Expired"]);

const { AccountCreation, TreasuryPayment } = SubmissionRequest.cases;

type Hold = Effect.Effect<void, TicketLapsed | JournalUnavailable, SqlClient>;

export class Sponsorship extends Context.Service<Sponsorship>()(
  "@delfos/relayer/Sponsorship",
  {
    make: Effect.fn("makeSponsorship")(function* (
      release: SubmissionConfig["release"],
    ) {
      const relayer = yield* Relayer;
      const queue = yield* SponsorQueue;
      const onboarding = yield* Onboarding;
      const submission = yield* Submission;
      const ledger = yield* Ledger;

      const sentAnswer = (request: SponsorshipRequest) =>
        relayer
          .find(request)
          .pipe(
            Effect.map(Option.map(answerOutcome)),
            Effect.map(
              Option.filter(
                (answer) =>
                  isFinal(answer) || SponsorshipAnswer.guards.Pending(answer),
              ),
            ),
          );

      const waitInLine = Effect.fn("waitInLine")(function* (
        ticket: Ticket,
        expiresAt: Option.Option<bigint>,
        attempt: (hold: Hold) => Effect.Effect<SponsorshipAnswer>,
      ) {
        const joined = yield* queue.join(ticket);

        if (Option.isNone(joined)) return busy;

        const place = joined.value;

        const answer = yield* Effect.gen(function* () {
          while (!(yield* hasPassed(expiresAt))) {
            const turn = yield* queue.turn(place);

            if (Option.isNone(turn)) return busy;

            if (turn.value.ahead === 0n) {
              const attempted = yield* attempt(queue.hold(place));

              if (!SponsorshipAnswer.guards.Busy(attempted)) return attempted;
            }

            yield* Effect.sleep("1 second");
          }

          return Expired.make({});
        }).pipe(
          Effect.catchTag("JournalUnavailable", ({ _tag }) =>
            unavailable(_tag),
          ),
          Effect.onInterrupt(() => Effect.ignore(queue.leave(place))),
        );

        yield* isUnsent(answer)
          ? queue.leave(place)
          : Effect.ignore(queue.leave(place));

        return answer;
      });

      const inLine = Effect.fn("inLine")(
        function* (
          request: SponsorshipRequest,
          lane: Lane,
          expiresAt: Option.Option<bigint>,
        ) {
          const { account } = yield* submission.identify(request.submission);

          const known = yield* sentAnswer(request);

          if (Option.isSome(known) && isFinal(known.value)) return known.value;

          const attempt = (hold: Hold) =>
            relayer
              .submit(request, hold)
              .pipe(Effect.map(answerOutcome), Effect.catch(answerFailure));

          const ticket = { account, requestId: request.requestId, lane };

          const answer = Option.isSome(known)
            ? yield* attempt(Effect.fail(new TicketLapsed()))
            : yield* waitInLine(ticket, expiresAt, attempt);

          if (!isUnsent(answer)) return answer;

          return yield* Effect.gen(function* () {
            const isElsewhere = yield* queue.isWaiting(ticket);

            return Option.getOrElse(yield* sentAnswer(request), () =>
              isElsewhere ? maybeSent : answer,
            );
          }).pipe(
            Effect.catchTag("JournalUnavailable", () =>
              Effect.succeed(Option.getOrElse(known, () => maybeSent)),
            ),
          );
        },
        Effect.catchTag("JournalUnavailable", () => Effect.succeed(maybeSent)),
      );

      const fund = Effect.fn("fund")(
        function* (account: string) {
          const admitted = Option.all({
            creation: yield* onboarding.creation(account),
            job: yield* onboarding.fundingJob(account),
          });

          if (Option.isNone(admitted)) {
            return yield* new NotAdmitted({ record: "creation" });
          }

          const { creation, job } = admitted.value;

          return yield* relayer
            .submit(
              yield* requestFor(
                job.requestId,
                TreasuryPayment.make({ creation }),
              ),
            )
            .pipe(
              Effect.map(answerOutcome),
              Effect.catch(answerFailure),
              Effect.map(creditOf),
            );
        },
        Effect.catchTag("JournalUnavailable", ({ _tag }) =>
          Effect.map(unavailable(_tag), creditOf),
        ),
      );

      return {
        fund,

        fundUnpaid: Effect.flatMap(
          onboarding.unpaidJob,
          Option.match({
            onNone: () => Effect.void,
            onSome: ({ account }) => Effect.asVoid(fund(account)),
          }),
        ),

        quote: Effect.fn("quote")(
          function* (
            { requestId, account, order }: typeof QuoteBody.Type,
            whenAdmitted: Effect.Effect<void>,
          ) {
            const creation = yield* onboarding.creation(account);

            if (Option.isNone(creation)) {
              return Rejected.make({ reason: "account" });
            }

            yield* whenAdmitted;

            if (yield* queue.isFull("trade")) return busy;

            const offering = yield* Effect.forkScoped(
              offerTrade(release, order).pipe(
                Effect.provideService(Ledger, ledger),
              ),
            );

            const capacity = yield* relayer.sponsorCapacity(FEE_CEILINGS.Trade);

            if (capacity !== "Open") return Unavailable.make({});

            const { intent, fee } = yield* Fiber.join(offering);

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
          Effect.scoped,
          Effect.catchTag("TradeRejected", () =>
            Effect.succeed(Refused.make({})),
          ),
        ),

        owner: (account: string) =>
          onboarding.creation(account).pipe(
            Effect.map(
              Option.match({
                onNone: (): SponsorshipAnswer =>
                  Rejected.make({ reason: "account" }),
                onSome: (creation) => Owner.make({ release, creation }),
              }),
            ),
          ),

        unsettled: (account: string) =>
          relayer
            .unsettledTrade(account)
            .pipe(
              Effect.map((trade) =>
                Unsettled.make({ trade: Option.getOrNull(trade) }),
              ),
            ),

        trade: (request: SponsorshipRequest, expiresAt: bigint) =>
          inLine(request, "trade", Option.some(expiresAt)),

        withdraw: Effect.fn("withdraw")(
          function* (request: SponsorshipRequest, claimed: CreationClaim) {
            const { account } = yield* submission.identify(request.submission);
            const creation = yield* onboarding.creation(account);

            if (!Option.exists(creation, (known) => isSame(known, claimed))) {
              return Rejected.make({ reason: "account" });
            }

            if (
              (yield* submission.hasLapsed(request.submission)) &&
              Option.isNone(yield* sentAnswer(request))
            ) {
              return Expired.make({});
            }

            return yield* inLine(request, "trade", Option.none());
          },
          Effect.catchTag(["JournalUnavailable", "LedgerUnavailable"], () =>
            Effect.succeed(maybeSent),
          ),
        ),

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
      };
    }),
  },
) {
  static readonly layer = (release: SubmissionConfig["release"]) =>
    Layer.effect(Sponsorship, Sponsorship.make(release));
}

export const requestFor = (requestId: string, submission: SubmissionRequest) =>
  Schema.encodeEffect(SubmissionRequest)(submission).pipe(
    Effect.orDie,
    Effect.map((encoded) => ({ requestId, submission: encoded })),
  );

const isUnderway = SponsorshipAnswer.isAnyOf(["Pending", "Busy", "Expired"]);

function creditOf(answer: SponsorshipAnswer): Credit {
  if (SponsorshipAnswer.guards.Settled(answer)) return "Added";

  return isUnderway(answer) ? "Pending" : "Unavailable";
}

const hasPassed = (expiresAt: Option.Option<bigint>) =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    Option.exists(expiresAt, (deadline) => BigInt(now) >= deadline * 1_000n),
  );
