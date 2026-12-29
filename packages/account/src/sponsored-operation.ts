import {
  Address,
  BASE_FEE,
  Networks,
  Operation,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Match, Option, Schema } from "effect";
import { signerToScVal } from "smart-account-kit";

import { deriveAccount } from "./creation.ts";
import { CreationClaim } from "./credential.ts";
import { SubmissionRejected } from "./errors.ts";
import { i128, invocation, isOwnerCall } from "./owner-call.ts";
import { isOwnerAssertion } from "./owner-proof.ts";
import { AccountRelease, ContractId, TreasuryId } from "./release.ts";
import {
  contextRuleIds,
  SIGNATURE_LEDGERS,
  tradeArgs,
  tradeAuthorization,
  TradeIntent,
  USDC_SAC,
} from "./trade.ts";
import {
  Withdrawal,
  WITHDRAWAL_LEDGERS,
  WITHDRAWAL_RULES,
  withdrawalArgs,
  withdrawalAuthorization,
} from "./withdrawal.ts";

export const TEST_CREDIT = 100_000_000n;

export const FEE_CEILINGS = {
  AccountCreation: 5_000_000n,
  Trade: 3_000_000n,
  Withdrawal: 1_500_000n,
  TreasuryPayment: 1_000_000n,
  Restore: 3_000_000n,
};

export const SubmissionConfig = Schema.Struct({
  release: AccountRelease,
  treasury: TreasuryId,
  inclusionFee: Schema.BigIntFromString.check(
    Schema.isBetweenBigInt({
      minimum: BigInt(BASE_FEE),
      maximum: FEE_CEILINGS.TreasuryPayment - 1n,
    }),
  ),
}).check(
  Schema.makeFilter(
    ({ release, treasury }) => String(release.sponsor) !== String(treasury),
  ),
);

export type SubmissionConfig = typeof SubmissionConfig.Type;

export const QuoteRecord = Schema.Struct({
  network: Schema.String,
  account: ContractId,
  ...TradeIntent.fields,
});

export type QuoteRecord = typeof QuoteRecord.Type;

export const SubmissionRequest = Schema.Union([
  Schema.TaggedStruct("AccountCreation", {
    credentialId: CreationClaim.fields.credentialId,
    publicKey: CreationClaim.fields.publicKey,
  }),
  Schema.TaggedStruct("Trade", {
    creation: CreationClaim,
    quote: QuoteRecord,
    intent: TradeIntent,
    authorization: Schema.String,
  }),
  Schema.TaggedStruct("Withdrawal", {
    creation: CreationClaim,
    withdrawal: Withdrawal,
    authorization: Schema.String,
  }),
  Schema.TaggedStruct("TreasuryPayment", { creation: CreationClaim }),
]).pipe(Schema.toTaggedUnion("_tag"));

export type SubmissionRequest = typeof SubmissionRequest.Type;

export type RequestOf<Tag> = Extract<SubmissionRequest, { readonly _tag: Tag }>;

export interface SponsoredOperation {
  readonly payer: string;
  readonly account: string;
  readonly operation: xdr.Operation;
  readonly authorization: Option.Option<OwnerAuthorization>;
}

export interface OwnerAuthorization {
  readonly nonce: bigint;
  readonly deadline?: bigint;
  readonly lastLedger: number;
  readonly signatureLedgers: number;
}

export function operationOf(
  config: SubmissionConfig,
  request: SubmissionRequest,
) {
  return Match.value(request).pipe(
    Match.tagsExhaustive({
      AccountCreation: (creation) => accountCreation(config, creation),
      Trade: (trade) => ownerTrade(config, trade),
      Withdrawal: (withdrawal) => ownerWithdrawal(config, withdrawal),
      TreasuryPayment: (payment) => treasuryPayment(config, payment),
    }),
  );
}

function accountCreation(
  { release }: SubmissionConfig,
  passkey: RequestOf<"AccountCreation">,
) {
  const derived = deriveAccount(release, passkey);

  const create = new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: Address.fromString(release.sponsor).toScAddress(),
        salt: derived.salt,
      }),
    ),
    executable: xdr.ContractExecutable.contractExecutableWasm(
      xdr.decodeBytes(release.accountWasmHash, "hex"),
    ),
    constructorArgs: derived.constructorArgs,
  });

  const deployer = bySource(
    new xdr.SorobanAuthorizedInvocation({
      function:
        xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
          create,
        ),
      subInvocations: [],
    }),
  );

  return Effect.succeed<SponsoredOperation>({
    payer: release.sponsor,
    account: derived.account,
    operation: Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeCreateContractV2(create),
      auth: [deployer],
    }),
    authorization: Option.none(),
  });
}

function treasuryPayment(
  { release, treasury }: SubmissionConfig,
  { creation }: RequestOf<"TreasuryPayment">,
) {
  const { account } = deriveAccount(release, creation);

  const args = [
    Address.fromString(treasury).toScVal(),
    Address.fromString(account).toScVal(),
    i128(TEST_CREDIT),
  ];

  return Effect.succeed<SponsoredOperation>({
    payer: treasury,
    account,
    operation: Operation.invokeContractFunction({
      contract: USDC_SAC,
      function: "transfer",
      args,
      auth: [bySource(invocation(USDC_SAC, "transfer", args))],
    }),
    authorization: Option.none(),
  });
}

const ownerTrade = Effect.fn("ownerTrade")(function* (
  { release }: SubmissionConfig,
  { creation, quote, intent, authorization }: RequestOf<"Trade">,
) {
  const { account } = deriveAccount(release, creation);

  if (!isQuoted(quote, account, intent)) {
    return yield* new SubmissionRejected({ reason: "terms" });
  }

  const { entry, nonce, lastLedger } = yield* ownerCall(
    release,
    creation,
    authorization,
    tradeAuthorization(account, intent),
    contextRuleIds(intent.action),
  );

  return {
    payer: release.sponsor,
    account,
    operation: Operation.invokeContractFunction({
      contract: intent.market,
      function: intent.action,
      args: tradeArgs(account, intent),
      auth: [entry],
    }),
    authorization: Option.some<OwnerAuthorization>({
      nonce,
      deadline: intent.expiresAt - 1n,
      lastLedger,
      signatureLedgers: SIGNATURE_LEDGERS[intent.action],
    }),
  } satisfies SponsoredOperation;
});

const ownerWithdrawal = Effect.fn("ownerWithdrawal")(function* (
  { release }: SubmissionConfig,
  { creation, withdrawal, authorization }: RequestOf<"Withdrawal">,
) {
  const { account } = deriveAccount(release, creation);

  const { entry, nonce, lastLedger } = yield* ownerCall(
    release,
    creation,
    authorization,
    withdrawalAuthorization(account, withdrawal),
    WITHDRAWAL_RULES,
  );

  return {
    payer: release.sponsor,
    account,
    operation: Operation.invokeContractFunction({
      contract: USDC_SAC,
      function: "transfer",
      args: withdrawalArgs(account, withdrawal),
      auth: [entry],
    }),
    authorization: Option.some<OwnerAuthorization>({
      nonce,
      lastLedger,
      signatureLedgers: WITHDRAWAL_LEDGERS,
    }),
  } satisfies SponsoredOperation;
});

const ownerCall = Effect.fn("ownerCall")(function* (
  release: AccountRelease,
  creation: CreationClaim,
  authorization: string,
  call: xdr.SorobanAuthorizedInvocation,
  ruleIds: ReadonlyArray<number>,
) {
  const { account, signer } = deriveAccount(release, creation);
  const unauthorized = new SubmissionRejected({ reason: "authorization" });

  const entry = yield* Effect.try({
    try: () => xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64"),
    catch: () => unauthorized,
  });

  if (
    entry.credentials.type !== "sorobanCredentialsAddressV2" ||
    !isOwnerCall(entry, account, call)
  ) {
    return yield* unauthorized;
  }

  const { nonce, signature, signatureExpirationLedger } =
    entry.credentials.addressV2;

  const assertion = ownerSignature(signature, signerToScVal(signer), ruleIds);

  if (Option.isNone(assertion)) return yield* unauthorized;

  if (!isOwnerAssertion(release, creation, entry, ruleIds, assertion.value)) {
    return yield* new SubmissionRejected({ reason: "assertion" });
  }

  return { entry, nonce, lastLedger: signatureExpirationLedger };
});

function isQuoted(quote: QuoteRecord, account: string, intent: TradeIntent) {
  return (
    quote.network === Networks.TESTNET &&
    quote.account === account &&
    QUOTED_TERMS.every((term) => quote[term] === intent[term])
  );
}

const QUOTED_TERMS = [
  "market",
  "action",
  "outcome",
  "amount",
  "minOut",
  "expiresAt",
] as const;

function bySource(rootInvocation: xdr.SorobanAuthorizedInvocation) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  });
}

function ownerSignature(
  signature: xdr.ScVal,
  signer: xdr.ScVal,
  ruleIds: ReadonlyArray<number>,
) {
  if (signature.type !== "scvMap") return Option.none();

  const [rules, signers, ...others] = signature.map ?? [];

  if (
    others.length > 0 ||
    rules?.key.toXdr("base64") !== symbol("context_rule_ids") ||
    signers?.key.toXdr("base64") !== symbol("signers") ||
    signers.val.type !== "scvMap"
  ) {
    return Option.none();
  }

  const [only, ...more] = signers.val.map ?? [];
  const expected = xdr.ScVal.scvVec(ruleIds.map((id) => xdr.ScVal.scvU32(id)));

  return more.length === 0 &&
    only?.key.toXdr("base64") === signer.toXdr("base64") &&
    only.val.type === "scvBytes" &&
    rules?.val.toXdr("base64") === expected.toXdr("base64")
    ? Option.some(only.val.bytes.toBytes())
    : Option.none();
}

function symbol(name: string) {
  return xdr.ScVal.scvSymbol(name).toXdr("base64");
}
