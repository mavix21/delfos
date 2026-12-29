import { SubmissionRequest } from "@delfos/account/sponsored-operation";
import { Submission } from "@delfos/account/submission";
import { Effect, Option } from "effect";

import { TradeBody, WithdrawalBody } from "../answer.ts";
import { RequestRejected } from "../errors.ts";
import { openQuote } from "../quote-record.ts";
import type { SponsorshipRequest } from "../relayer.ts";
import { requestFor } from "../sponsorship.ts";
import { readBody } from "./body.ts";

const { Trade, Withdrawal } = SubmissionRequest.cases;

export interface OwnerRequest {
  readonly request: SponsorshipRequest;
  readonly account: string;
  readonly expiresAt: Option.Option<bigint>;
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

  return yield* verifyOwned(
    yield* requestFor(
      requestId,
      Trade.make({ creation, quote, intent, authorization }),
    ),
    Option.some(intent.expiresAt),
  );
});

export const verifyWithdrawal = Effect.fn("verifyWithdrawal")(function* (
  request: Request,
) {
  const { requestId, ...withdrawal } = yield* readBody(request, WithdrawalBody);

  return yield* verifyOwned(
    yield* requestFor(requestId, Withdrawal.make(withdrawal)),
    Option.none(),
  );
});

const verifyOwned = Effect.fn("verifyOwned")(function* (
  request: SponsorshipRequest,
  expiresAt: OwnerRequest["expiresAt"],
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

  return { request, account, expiresAt } satisfies OwnerRequest;
});
