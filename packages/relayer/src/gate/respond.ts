import { Effect, Schema } from "effect";

import { type Rejection, SponsorshipAnswer } from "../answer.ts";
import { RETRY_SECONDS } from "../relayer.ts";

const REJECTION_STATUS = {
  registration: 403,
  "sign-in": 403,
  route: 404,
  method: 405,
  origin: 403,
  browser: 403,
  media: 415,
  size: 413,
  body: 400,
  schema: 400,
  record: 400,
  account: 403,
  authorization: 403,
  assertion: 403,
  terms: 409,
  nonce: 409,
} satisfies Record<Rejection, number>;

const statusOf = SponsorshipAnswer.match({
  Verification: () => 200,
  Challenge: () => 200,
  Created: () => 200,
  SignInChallenge: () => 200,
  SignedIn: () => 200,
  Owner: () => 200,
  Unsettled: () => 200,
  Browser: () => 200,
  Quoted: () => 200,
  Settled: () => 200,
  Failed: () => 200,
  Pending: () => 202,
  Busy: () => 503,
  Expired: () => 410,
  Refused: () => 409,
  Unavailable: () => 503,
  Rejected: ({ reason }) => REJECTION_STATUS[reason],
});

const isRetryable = SponsorshipAnswer.isAnyOf(["Busy", "Pending"]);

export interface GateReply {
  readonly answer: SponsorshipAnswer;
  readonly cookie?: string;
}

export const respond = Effect.fn("respond")(function* ({
  answer,
  cookie,
}: GateReply) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });

  if (cookie) headers.set("Set-Cookie", cookie);

  if (isRetryable(answer)) headers.set("Retry-After", String(RETRY_SECONDS));

  const body = yield* Schema.encodeEffect(
    Schema.fromJsonString(SponsorshipAnswer),
  )(answer);

  return new Response(body, { status: statusOf(answer), headers });
}, Effect.orDie);
