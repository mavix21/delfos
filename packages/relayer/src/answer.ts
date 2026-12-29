import {
  CreationClaim,
  Registration,
  SignIn,
} from "@delfos/account/credential";
import { AccountRelease, ContractId } from "@delfos/account/release";
import { TradeIntent, TradeOrder } from "@delfos/account/trade";
import { Withdrawal } from "@delfos/account/withdrawal";
import { Schema, SchemaTransformation } from "effect";

const RegistrationId = Schema.String.check(Schema.isUUID());

export const RegistrationRequest = Schema.Union([
  Schema.TaggedStruct("Begin", {}),
  Schema.TaggedStruct("Admit", {
    registrationId: RegistrationId,
    token: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  }),
  Schema.TaggedStruct("Register", {
    registrationId: RegistrationId,
    ...Registration.fields,
  }),
  Schema.TaggedStruct("Resume", {
    registrationId: RegistrationId,
    account: ContractId,
  }),
]).pipe(Schema.toTaggedUnion("_tag"));

export const SignInRequest = Schema.Union([
  Schema.TaggedStruct("Begin", {}),
  Schema.TaggedStruct("Assert", SignIn.fields),
]).pipe(Schema.toTaggedUnion("_tag"));

export const RequestId = Schema.String.check(Schema.isUUID()).pipe(
  Schema.decode(SchemaTransformation.toLowerCase()),
);

export const QuoteBody = Schema.Struct({
  requestId: RequestId,
  account: ContractId,
  order: TradeOrder,
});

export const TradeBody = Schema.Struct({
  record: Schema.String,
  intent: TradeIntent,
  authorization: Schema.String,
});

export const WithdrawalBody = Schema.Struct({
  requestId: RequestId,
  creation: CreationClaim,
  withdrawal: Withdrawal,
  authorization: Schema.String,
});

export const Rejection = Schema.Literals([
  "registration",
  "sign-in",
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

export const Credit = Schema.Literals(["Pending", "Added", "Unavailable"]);

export type Credit = typeof Credit.Type;

export const SponsorshipAnswer = Schema.Union([
  Schema.TaggedStruct("Verification", { url: Schema.String }),
  Schema.TaggedStruct("Challenge", {
    registrationId: Schema.String,
    challenge: Schema.String,
    userHandle: Schema.String,
    release: AccountRelease,
  }),
  Schema.TaggedStruct("Created", { account: ContractId, credit: Credit }),
  Schema.TaggedStruct("SignInChallenge", {
    challenge: Schema.String,
    release: AccountRelease,
  }),
  Schema.TaggedStruct("SignedIn", { account: ContractId }),
  Schema.TaggedStruct("Owner", {
    release: AccountRelease,
    creation: CreationClaim,
  }),
  Schema.TaggedStruct("Unsettled", {
    trade: Schema.NullOr(
      Schema.Struct({ hash: Schema.String, intent: TradeIntent }),
    ),
  }),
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
