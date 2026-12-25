import {
  Address,
  FeeBumpTransaction,
  hash,
  Networks,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Fiber, Option, Schema } from "effect";
import {
  createWebAuthnSigner,
  signersEqual,
  signerToScVal,
} from "smart-account-kit";
import { Client } from "smart-account-kit-bindings";

import {
  accountForCredential,
  CreationClaim,
  Hex32,
  type Passkey,
} from "./credential.ts";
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

export const CreationEvidence = Schema.Struct({
  ...CreationClaim.fields,
  account: ContractId,
  accountWasmHash: Schema.Literal(ACCOUNT_WASM_HASH),
  constructorArgsHash: Hex32,
});

export type CreationEvidence = typeof CreationEvidence.Type;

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

export function deriveAccount(release: AccountRelease, passkey: Passkey) {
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
    account: accountForCredential(release, passkey.credentialId),
    salt: hash(passkey.credentialId),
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

  const expected = deriveAccount(release, claim);
  const checkingRelease = yield* Effect.forkScoped(verifyRelease(release));
  const finding = yield* Effect.forkScoped(findCreation(claim));

  const checkingRule = yield* Effect.forkScoped(
    verifyOwnerRule(release, expected),
  );

  yield* Fiber.join(checkingRelease);
  const found = yield* Fiber.join(finding);

  if (Option.isNone(found)) {
    return yield* new CreationNotFound({
      transactionHash: claim.transactionHash,
    });
  }

  yield* verifyTransaction(release, claim, expected, found.value);
  yield* Fiber.join(checkingRule);

  return CreationEvidence.make({
    ...claim,
    account: expected.account,
    accountWasmHash: release.accountWasmHash,
    constructorArgsHash: expected.constructorArgsHash,
  });
}, Effect.scoped);

const findCreation = Effect.fn("findCreation")(function* ({
  transactionHash,
}: CreationClaim) {
  const ledger = yield* Ledger;
  const { found } = yield* ledger.rpcTransaction(transactionHash);

  return Option.isSome(found)
    ? found
    : yield* ledger.historyTransaction(transactionHash);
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

  const readingRule = yield* Effect.forkScoped(
    Effect.all(
      [
        view("get_context_rule", [xdr.ScVal.scvU32(0)], OriginalRule),
        view("get_context_rules_count", [], Schema.Literal(1)),
      ],
      { concurrency: "unbounded" },
    ),
  );

  const running = yield* ledger.executableHash(expected.account);

  if (!Option.contains(running, release.accountWasmHash)) {
    return yield* new AccountRejected({ reason: "code" });
  }

  const [rule] = yield* Fiber.join(readingRule);

  if (!signersEqual(rule.signers[0], expected.signer)) {
    return yield* new AccountRejected({ reason: "rule" });
  }
}, Effect.scoped);

function argsHash(args: ReadonlyArray<xdr.ScVal>) {
  return hex(hash(xdr.ScVal.scvVec([...args]).toXdr()));
}

function hex(bytes: Uint8Array) {
  return xdr.encodeBytes(bytes, "hex");
}
