import { SubmissionRequest } from "@delfos/account/sponsored-operation";
import { Submission } from "@delfos/account/submission";
import { Effect, Option } from "effect";

import {
  type SponsorshipAnswer,
  TradeBody,
  WithdrawalBody,
} from "../answer.ts";
import type { SubmitFailure } from "../answering.ts";
import { RequestRejected } from "../errors.ts";
import { openQuote } from "../quote-record.ts";
import type { SponsorshipRequest } from "../relayer.ts";
import { requestFor, type Sponsorship } from "../sponsorship.ts";
import { readBody } from "./body.ts";

const { Trade, Withdrawal } = SubmissionRequest.cases;

export interface OwnerRequest {
  readonly request: SponsorshipRequest;
  readonly account: string;
  readonly submit: (
    sponsorship: Sponsorship["Service"],
  ) => Effect.Effect<SponsorshipAnswer, SubmitFailure>;
}

export const verifyTrade = Effect.fn("verifyTrade")(function* (
  request: Request,
) {
  const { record, intent, authorization } = yield* readBody(request, TradeBody);
  const issued = yield* openQuote(record);

  if (Option.isNone(issued)) {
    return yield* new RequestRejected({ reason: "record" });
  }

  const { requestId, creation, quote } = issued.value;

  const sponsored = yield* requestFor(
    requestId,
    Trade.make({ creation, quote, intent, authorization }),
  );

  return yield* verifyOwned(sponsored, ({ trade }) =>
    trade(sponsored, intent.expiresAt),
  );
});

export const verifyWithdrawal = Effect.fn("verifyWithdrawal")(function* (
  request: Request,
) {
  const { requestId, ...signed } = yield* readBody(request, WithdrawalBody);
  const sponsored = yield* requestFor(requestId, Withdrawal.make(signed));

  return yield* verifyOwned(sponsored, ({ withdraw }) =>
    withdraw(sponsored, signed.creation),
  );
});

const verifyOwned = Effect.fn("verifyOwned")(function* (
  request: SponsorshipRequest,
  submit: OwnerRequest["submit"],
) {
  const { identify } = yield* Submission;

  const { account } = yield* identify(request.submission).pipe(
    Effect.catchTag("SubmissionRejected", (rejected) =>
      Effect.fail(
        rejected.reason === "authorization"
          ? new RequestRejected({ reason: "authorization" })
          : rejected,
      ),
    ),
  );

  return { request, account, submit } satisfies OwnerRequest;
});
