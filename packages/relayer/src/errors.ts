import { Schema } from "effect";

import { Rejection } from "./answer.ts";

export class JournalUnavailable extends Schema.TaggedError<JournalUnavailable>()(
  "JournalUnavailable",
  { operation: Schema.String },
) {
  override get message() {
    return `The submission journal did not complete ${this.operation}`;
  }
}

export class EnvelopeUnreadable extends Schema.TaggedError<EnvelopeUnreadable>()(
  "EnvelopeUnreadable",
  { hash: Schema.String },
) {
  override get message() {
    return `The journaled envelope of ${this.hash} cannot be opened with this key`;
  }
}

export class SponsorshipRejected extends Schema.TaggedError<SponsorshipRejected>()(
  "SponsorshipRejected",
  { reason: Schema.Literals(["terms", "nonce"]) },
) {
  override get message() {
    return `The request reuses an identity already bound to another one: ${this.reason}`;
  }
}

export class PayerUnfunded extends Schema.TaggedError<PayerUnfunded>()(
  "PayerUnfunded",
  { payer: Schema.String },
) {
  override get message() {
    return `The payer ${this.payer} does not exist on testnet`;
  }
}

export class RelayerMisconfigured extends Schema.TaggedError<RelayerMisconfigured>()(
  "RelayerMisconfigured",
  {
    setting: Schema.Literals([
      "sponsor key",
      "treasury key",
      "envelope key",
      "fee budget",
    ]),
  },
) {
  override get message() {
    return `The relayer cannot start: invalid ${this.setting}`;
  }
}

export class TicketLapsed extends Schema.TaggedError<TicketLapsed>()(
  "TicketLapsed",
  {},
) {
  override get message() {
    return "The request no longer holds its place in the sponsor queue";
  }
}

export class OnboardingClosed extends Schema.TaggedError<OnboardingClosed>()(
  "OnboardingClosed",
  {},
) {
  override get message() {
    return "No onboarding records are available to admit anyone";
  }
}

export class NotAdmitted extends Schema.TaggedError<NotAdmitted>()(
  "NotAdmitted",
  { record: Schema.Literals(["registration", "creation"]) },
) {
  override get message() {
    return `Onboarding holds no verified ${this.record} for this request`;
  }
}

export class GateClosed extends Schema.TaggedError<GateClosed>()(
  "GateClosed",
  {},
) {
  override get message() {
    return "The Worker is missing a valid sponsorship setting";
  }
}

export class RequestRejected extends Schema.TaggedError<RequestRejected>()(
  "RequestRejected",
  { reason: Rejection },
) {
  override get message() {
    return `The sponsorship request was not accepted: ${this.reason}`;
  }
}
