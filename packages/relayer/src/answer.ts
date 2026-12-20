import { TradeIntent } from "@delfos/account/trade";
import { Schema } from "effect";

export const Rejection = Schema.Literals([
  "route",
  "method",
  "origin",
  "browser",
  "media",
  "size",
  "body",
  "schema",
  "record",
  "account",
  "authorization",
  "assertion",
  "terms",
  "nonce",
]);

export type Rejection = typeof Rejection.Type;

export const SponsorshipAnswer = Schema.Union([
  Schema.TaggedStruct("Browser", { csrfToken: Schema.String }),
  Schema.TaggedStruct("Quoted", {
    record: Schema.String,
    intent: TradeIntent,
    fee: Schema.BigIntFromString,
  }),
  Schema.TaggedStruct("Settled", { hash: Schema.String, ledger: Schema.Int }),
  Schema.TaggedStruct("Failed", { hash: Schema.String, ledger: Schema.Int }),
  Schema.TaggedStruct("Pending", { hash: Schema.optionalKey(Schema.String) }),
  Schema.TaggedStruct("Busy", { retryAfterSeconds: Schema.Int }),
  Schema.TaggedStruct("Expired", {}),
  Schema.TaggedStruct("Refused", {}),
  Schema.TaggedStruct("Unavailable", {}),
  Schema.TaggedStruct("Rejected", { reason: Rejection }),
]).pipe(Schema.toTaggedUnion("_tag"));

export type SponsorshipAnswer = typeof SponsorshipAnswer.Type;
