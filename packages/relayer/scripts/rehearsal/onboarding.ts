import { holdings } from "@delfos/account/round";
import { TEST_CREDIT } from "@delfos/account/sponsored-operation";
import { Effect } from "effect";

import { SponsorshipAnswer } from "../../src/answer.ts";
import { type Customer, lookUp, newCustomer, unexpected } from "./customer.ts";
import { sentEnvelopes } from "./journal.ts";
import { passed, requireThat } from "./report.ts";
import type { Stage } from "./stage.ts";

const { Rejected, SignedIn, Unsettled } = SponsorshipAnswer.guards;

export const rehearseSetup = Effect.fn("rehearseSetup")(function* (
  stage: Stage,
) {
  const customer = yield* newCustomer(stage);

  yield* customer.register;
  yield* customer.untilCredit("Added");
  yield* customer.untilCredit("Added");
  yield* requireOneCredit(stage, customer);

  yield* passed("one passkey creates an account with one $10 credit", {
    account: customer.account,
    assertions: customer.assertions(),
  });

  return customer;
});

export const rehearseReturn = Effect.fn("rehearseReturn")(function* (
  stage: Stage,
  customer: Customer,
) {
  const { cash } = yield* holdings(null, customer.account, null);
  const { transactionHash } = yield* customer.creation;
  const unsettled = yield* lookUp(stage, "unsettled", customer.account);

  if (!Unsettled(unsettled) || unsettled.trade !== null) {
    return yield* unexpected("no trade waiting", unsettled);
  }

  yield* requireThat(
    "a known account reads without a prompt",
    cash === TEST_CREDIT && customer.assertions() === 0,
    `${cash} in Cash after ${customer.assertions()} assertions`,
  );

  yield* passed("a known account reads its Cash without a prompt", {
    creation: transactionHash,
    assertions: customer.assertions(),
  });

  const { answer, repeated } = yield* customer.signIn();

  if (!SignedIn(answer) || answer.account !== customer.account) {
    return yield* unexpected("the original account", answer);
  }

  if (!Rejected(repeated)) {
    return yield* unexpected("a sign-in used only once", repeated);
  }

  yield* requireThat(
    "one assertion signs in",
    customer.assertions() === 1,
    `${customer.assertions()} assertions`,
  );
  yield* requireOneCredit(stage, customer);

  yield* passed("a clean browser finds the same account with one assertion", {
    account: answer.account,
    assertions: customer.assertions(),
  });
});

const requireOneCredit = Effect.fn("requireOneCredit")(function* (
  stage: Stage,
  { account }: Customer,
) {
  const envelopes = yield* sentEnvelopes(stage);

  const credits = envelopes.filter(
    (envelope) =>
      envelope.account === account &&
      envelope.purpose === "Operation" &&
      envelope.outcome === "Succeeded" &&
      envelope.payer === stage.treasury.publicKey(),
  );

  yield* requireThat(
    "one credit per account",
    credits.length === 1,
    `${credits.length} payments`,
  );
});
