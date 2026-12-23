import { Schema } from "effect";

export class LedgerUnavailable extends Schema.TaggedError<LedgerUnavailable>()(
  "LedgerUnavailable",
  { request: Schema.String },
) {
  override get message() {
    return `Testnet did not answer ${this.request}. This says nothing about the ledger`;
  }
}

export class ReleaseRejected extends Schema.TaggedError<ReleaseRejected>()(
  "ReleaseRejected",
  {
    reason: Schema.Literals(["network", "sponsor", "account-code", "verifier"]),
  },
) {
  override get message() {
    return `The live network does not match the account release: ${this.reason}`;
  }
}

export class CreationNotFound extends Schema.TaggedError<CreationNotFound>()(
  "CreationNotFound",
  { transactionHash: Schema.String },
) {
  override get message() {
    return `Neither RPC nor Horizon has the creation transaction ${this.transactionHash}`;
  }
}

export const CreationFault = Schema.Literals([
  "failed",
  "ledger",
  "envelope",
  "hash",
  "source",
  "operation",
  "deployer",
  "salt",
  "code",
  "constructor",
]);

export type CreationFault = typeof CreationFault.Type;

export class CreationRejected extends Schema.TaggedError<CreationRejected>()(
  "CreationRejected",
  { reason: CreationFault },
) {
  override get message() {
    return `The transaction is not this passkey's account creation: ${this.reason}`;
  }
}

export class AccountRejected extends Schema.TaggedError<AccountRejected>()(
  "AccountRejected",
  { reason: Schema.Literals(["code", "rule"]) },
) {
  override get message() {
    return `The live account no longer has only its original owner: ${this.reason}`;
  }
}

export const TradeFault = Schema.Literals([
  "connection",
  "market",
  "quote",
  "refused",
  "authorization",
  "superseded",
  "cancelled",
  "signing",
]);

export type TradeFault = typeof TradeFault.Type;

export class TradeRejected extends Schema.TaggedError<TradeRejected>()(
  "TradeRejected",
  { reason: TradeFault },
) {
  override get message() {
    return `The trade was not signed: ${this.reason}`;
  }
}

export const SubmissionFault = Schema.Literals([
  "authorization",
  "assertion",
  "terms",
  "quote",
  "fee",
  "exists",
  "inventory",
  "simulation",
  "envelope",
]);

export type SubmissionFault = typeof SubmissionFault.Type;

export class SubmissionRejected extends Schema.TaggedError<SubmissionRejected>()(
  "SubmissionRejected",
  { reason: SubmissionFault },
) {
  override get message() {
    return `The transaction was not assembled or sent: ${this.reason}`;
  }
}
