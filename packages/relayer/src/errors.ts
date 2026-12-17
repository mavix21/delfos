import { Schema } from "effect";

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
