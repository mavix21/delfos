import {
  Address,
  FeeBumpTransaction,
  hash,
  Networks,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";
import {
  createWebAuthnSigner,
  signersEqual,
  signerToScVal,
} from "smart-account-kit";
import { Client } from "smart-account-kit-bindings";

import {
  AccountRejected,
  type CreationFault,
  CreationNotFound,
  CreationRejected,
} from "./errors.ts";
import { Ledger, type LedgerTransaction, RPC_URL } from "./ledger.ts";
import {
  type AccountRelease,
  ACCOUNT_WASM_HASH,
  ContractId,
  verifyRelease,
} from "./release.ts";

const Hex32 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

const CredentialId = Schema.Uint8ArrayFromBase64Url.check(
  Schema.makeFilter((id: Uint8Array) => id.length >= 1 && id.length <= 191),
);

const PublicKey = Schema.Uint8ArrayFromBase64Url.check(
  Schema.makeFilter((key: Uint8Array) => key.length === 65 && key[0] === 4),
);

export const CreationClaim = Schema.Struct({
  credentialId: CredentialId,
  publicKey: PublicKey,
  transactionHash: Hex32,
  ledger: Schema.Int.check(Schema.isGreaterThan(0)),
});

export type CreationClaim = typeof CreationClaim.Type;

export const CreationEvidence = Schema.Struct({
  ...CreationClaim.fields,
  account: ContractId,
  accountWasmHash: Schema.Literal(ACCOUNT_WASM_HASH),
  constructorArgsHash: Hex32,
});

export type CreationEvidence = typeof CreationEvidence.Type;

export type Passkey = Pick<CreationClaim, "credentialId" | "publicKey">;

const OriginalRule = Schema.Struct({
  id: Schema.Literal(0),
  name: Schema.Literal("multisig"),
  context_type: Schema.Struct({ tag: Schema.Literal("Default") }),
  valid_until: Schema.Null,
  signers: Schema.Tuple([
    Schema.Struct({
      tag: Schema.Literal("External"),
      values: Schema.Tuple([Schema.String, Schema.Uint8Array]),
    }),
  ]),
  signer_ids: Schema.Tuple([Schema.Literal(0)]),
  policies: Schema.Tuple([]),
  policy_ids: Schema.Tuple([]),
});

export function accountForCredential(
  release: AccountRelease,
  credentialId: Uint8Array,
) {
  return accountAddress(release, hash(credentialId));
}

function accountAddress(release: AccountRelease, salt: Uint8Array) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(Networks.TESTNET)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(release.sponsor).toScAddress(),
          salt,
        }),
      ),
    }),
  );

  return ContractId.make(StrKey.encodeContract(hash(preimage.toXdr())));
}

export function deriveAccount(release: AccountRelease, passkey: Passkey) {
  const salt = hash(passkey.credentialId);

  const signer = createWebAuthnSigner(
    release.verifier.address,
    passkey.publicKey,
    passkey.credentialId,
  );

  const constructorArgs = [
    xdr.ScVal.scvVec([signerToScVal(signer)]),
    xdr.ScVal.scvMap([]),
  ];

  return {
    account: accountAddress(release, salt),
    salt,
    signer,
    constructorArgs,
    constructorArgsHash: argsHash(constructorArgs),
  };
}

export const verifyCreation = Effect.fn("verifyCreation")(function* (
  release: AccountRelease,
  submitted: typeof CreationClaim.Encoded,
) {
  const claim = yield* Schema.decodeEffect(CreationClaim)(submitted);

  yield* verifyRelease(release);

  const ledger = yield* Ledger;
  const { found: recent } = yield* ledger.rpcTransaction(claim.transactionHash);

  const found = Option.isSome(recent)
    ? recent
    : yield* ledger.historyTransaction(claim.transactionHash);

  if (Option.isNone(found)) {
    return yield* new CreationNotFound({
      transactionHash: claim.transactionHash,
    });
  }

  const expected = deriveAccount(release, claim);

  yield* verifyTransaction(release, claim, expected, found.value);
  yield* verifyOwnerRule(release, expected);

  return CreationEvidence.make({
    ...claim,
    account: expected.account,
    accountWasmHash: release.accountWasmHash,
    constructorArgsHash: expected.constructorArgsHash,
  });
});

const verifyTransaction = Effect.fn("verifyTransaction")(function* (
  release: AccountRelease,
  claim: CreationClaim,
  expected: ReturnType<typeof deriveAccount>,
  found: LedgerTransaction,
) {
  const rejected = (reason: CreationFault) => new CreationRejected({ reason });

  if (!found.successful) return yield* rejected("failed");

  if (found.ledger !== claim.ledger) return yield* rejected("ledger");

  const transaction = yield* Effect.try({
    try: () => TransactionBuilder.fromXdr(found.envelope, Networks.TESTNET),
    catch: () => rejected("envelope"),
  });

  if (transaction instanceof FeeBumpTransaction) {
    return yield* rejected("envelope");
  }

  if (hex(transaction.hash()) !== claim.transactionHash) {
    return yield* rejected("hash");
  }

  if (transaction.source !== release.sponsor) return yield* rejected("source");

  const [operation, ...others] = transaction.operations;

  if (
    others.length > 0 ||
    operation?.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeCreateContractV2"
  ) {
    return yield* rejected("operation");
  }

  const create = operation.func.createContractV2;
  const preimage = create.contractIdPreimage;

  if (
    preimage.type !== "contractIdPreimageFromAddress" ||
    Address.fromScAddress(preimage.fromAddress.address).toString() !==
      release.sponsor
  ) {
    return yield* rejected("deployer");
  }

  if (hex(preimage.fromAddress.salt.toBytes()) !== hex(expected.salt)) {
    return yield* rejected("salt");
  }

  if (
    create.executable.type !== "contractExecutableWasm" ||
    hex(create.executable.wasmHash.toBytes()) !== release.accountWasmHash
  ) {
    return yield* rejected("code");
  }

  if (argsHash(create.constructorArgs) !== expected.constructorArgsHash) {
    return yield* rejected("constructor");
  }
});

export const verifyOwnerRule = Effect.fn("verifyOwnerRule")(function* (
  release: AccountRelease,
  expected: ReturnType<typeof deriveAccount>,
) {
  const ledger = yield* Ledger;
  const running = yield* ledger.executableHash(expected.account);

  if (!Option.contains(running, release.accountWasmHash)) {
    return yield* new AccountRejected({ reason: "code" });
  }

  const { spec } = new Client({
    contractId: expected.account,
    networkPassphrase: Networks.TESTNET,
    rpcUrl: RPC_URL,
  });

  const view = <S extends Schema.Top>(
    method: string,
    args: Array<xdr.ScVal>,
    schema: S,
  ) =>
    ledger.read(release.sponsor, expected.account, method, args).pipe(
      Effect.flatMap(Effect.fromOption),
      Effect.flatMap((value) =>
        Effect.try({
          try: () => spec.funcResToNative(method, value),
          catch: () => new AccountRejected({ reason: "rule" }),
        }),
      ),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.catchTags({
        NoSuchElementError: () => new AccountRejected({ reason: "rule" }),
        SchemaError: () => new AccountRejected({ reason: "rule" }),
      }),
    );

  yield* view("get_context_rules_count", [], Schema.Literal(1));

  const rule = yield* view(
    "get_context_rule",
    [xdr.ScVal.scvU32(0)],
    OriginalRule,
  );

  if (!signersEqual(rule.signers[0], expected.signer)) {
    return yield* new AccountRejected({ reason: "rule" });
  }
});

function argsHash(args: ReadonlyArray<xdr.ScVal>) {
  return hex(hash(xdr.ScVal.scvVec([...args]).toXdr()));
}

function hex(bytes: Uint8Array) {
  return xdr.encodeBytes(bytes, "hex");
}
