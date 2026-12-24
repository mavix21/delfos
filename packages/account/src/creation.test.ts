import { assert, describe, it } from "@effect/vitest";
import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";
import { createWebAuthnSigner, signerToScVal } from "smart-account-kit";

import { CreationEvidence, verifyCreation } from "./creation.ts";
import { CreationClaim } from "./credential.ts";
import { fakeLedger, type FakeTestnet } from "./fake-ledger.ts";
import fixture from "./fixtures/testnet-account.json" with { type: "json" };
import { AccountRelease } from "./release.ts";

const VERIFIER_CODE =
  "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76";

const ACCOUNT_CODE =
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

const OTHER_CODE = "ab".repeat(32);

const OTHER_PAYER = Keypair.random().publicKey();

const OTHER_PUBLIC_KEY = new Uint8Array(65).fill(4);

const release = Schema.decodeSync(AccountRelease)({
  accountWasmHash: ACCOUNT_CODE,
  verifier: { address: fixture.verifier, wasmHash: VERIFIER_CODE },
  sponsor: fixture.sponsor,
  relyingPartyId: "sign.delfos.example",
  exclusiveRelyingPartyControl: true,
});

const captured = TransactionBuilder.fromXdr(fixture.envelope, Networks.TESTNET);

const [operation] = "operations" in captured ? captured.operations : [];

assert(operation?.type === "invokeHostFunction");

assert(operation.func.type === "hostFunctionTypeCreateContractV2");

const create = operation.func.createContractV2;

assert(create.contractIdPreimage.type === "contractIdPreimageFromAddress");

const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const salt = create.contractIdPreimage.fromAddress.salt.toBytes();
const credentialId = bytes(fixture.credentialId);

const signer = (publicKey: Uint8Array) =>
  signerToScVal(
    createWebAuthnSigner(fixture.verifier, publicKey, credentialId),
  );

const originalSigner = signer(bytes(fixture.publicKey));

const constructorArgs = (
  signers: Array<xdr.ScVal>,
  policies: Array<xdr.ScMapEntry> = [],
) => [xdr.ScVal.scvVec(signers), xdr.ScVal.scvMap(policies)];

interface World {
  readonly testnet: FakeTestnet;
  claim: typeof CreationClaim.Encoded;
}

const world = (): World => {
  const transaction = {
    successful: true,
    ledger: fixture.ledger,
    envelope: fixture.envelope,
    charged: Option.none(),
  };

  return {
    testnet: {
      passphrase: Networks.TESTNET,
      protocolVersion: 30,
      sponsorFunded: true,
      code: new Set([ACCOUNT_CODE, VERIFIER_CODE]),
      executables: new Map([
        [fixture.verifier, VERIFIER_CODE],
        [fixture.account, ACCOUNT_CODE],
      ]),
      views: new Map([
        ["get_context_rules_count", xdr.ScVal.scvU32(1)],
        ["get_context_rule", xdr.ScVal.fromXdr(fixture.rule, "base64")],
      ]),
      rpc: new Map([[fixture.transactionHash, transaction]]),
      history: new Map(),
    },
    claim: {
      credentialId: fixture.credentialId,
      publicKey: fixture.publicKey,
      transactionHash: fixture.transactionHash,
      ledger: fixture.ledger,
    },
  };
};

interface Submission {
  readonly source?: string;
  readonly operation?: xdr.Operation;
  readonly followedBy?: ReadonlyArray<xdr.Operation>;
}

const submit = (
  target: World,
  {
    source = release.sponsor,
    operation = creation({}),
    followedBy = [],
  }: Submission,
) => {
  const builder = new TransactionBuilder(new Account(source, "1"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  }).addOperation(operation);

  for (const next of followedBy) {
    builder.addOperation(next);
  }

  const transaction = builder.setTimeout(0).build();

  const hash = xdr.encodeBytes(transaction.hash(), "hex");

  target.claim = { ...target.claim, transactionHash: hash };
  target.testnet.rpc.set(hash, {
    successful: true,
    ledger: fixture.ledger,
    envelope: transaction.toXdr(),
    charged: Option.none(),
  });
};

interface Creation {
  readonly deployer?: string;
  readonly wasmHash?: string;
  readonly args?: Array<xdr.ScVal>;
}

function creation({
  deployer = release.sponsor,
  wasmHash = ACCOUNT_CODE,
  args = constructorArgs([originalSigner]),
}: Creation) {
  return Operation.createCustomContract({
    address: Address.fromString(deployer),
    wasmHash: xdr.decodeBytes(wasmHash, "hex"),
    salt,
    constructorArgs: args,
  });
}

const changeRule = (target: World, field: string, value: xdr.ScVal) => {
  const rule = xdr.ScVal.fromXdr(fixture.rule, "base64");

  assert(rule.type === "scvMap");

  target.testnet.views.set(
    "get_context_rule",
    xdr.ScVal.scvMap(
      (rule.map ?? []).map((entry) =>
        entry.key.type === "scvSymbol" && entry.key.sym.toString() === field
          ? new xdr.ScMapEntry({ key: entry.key, val: value })
          : entry,
      ),
    ),
  );
};

const verify = (target: World) =>
  verifyCreation(release, target.claim).pipe(
    Effect.provide(fakeLedger(target.testnet)),
  );

const evidence = {
  credentialId: fixture.credentialId,
  publicKey: fixture.publicKey,
  transactionHash: fixture.transactionHash,
  ledger: fixture.ledger,
  account: fixture.account,
  accountWasmHash: ACCOUNT_CODE,
  constructorArgsHash: fixture.constructorArgsHash,
};

const refusals: ReadonlyArray<{
  readonly name: string;
  readonly arrange: (target: World) => void;
  readonly tag: Effect.Error<ReturnType<typeof verify>>["_tag"];
  readonly reason?: string;
}> = [
  {
    name: "testnet runs another protocol",
    arrange: ({ testnet }) => {
      testnet.protocolVersion = 31;
    },
    tag: "ReleaseRejected",
    reason: "network",
  },
  {
    name: "the RPC serves another network",
    arrange: ({ testnet }) => {
      testnet.passphrase = Networks.PUBLIC;
    },
    tag: "ReleaseRejected",
    reason: "network",
  },
  {
    name: "the sponsor account does not exist",
    arrange: ({ testnet }) => {
      testnet.sponsorFunded = false;
    },
    tag: "ReleaseRejected",
    reason: "sponsor",
  },
  {
    name: "the account code is missing",
    arrange: ({ testnet }) => {
      testnet.code.delete(ACCOUNT_CODE);
    },
    tag: "ReleaseRejected",
    reason: "account-code",
  },
  {
    name: "the verifier runs other code",
    arrange: ({ testnet }) => {
      testnet.executables.set(fixture.verifier, OTHER_CODE);
    },
    tag: "ReleaseRejected",
    reason: "verifier",
  },
  {
    name: "the verifier code is missing",
    arrange: ({ testnet }) => {
      testnet.code.delete(VERIFIER_CODE);
    },
    tag: "ReleaseRejected",
    reason: "verifier",
  },
  {
    name: "neither RPC nor Horizon has the transaction",
    arrange: ({ testnet }) => {
      testnet.rpc.clear();
    },
    tag: "CreationNotFound",
  },
  {
    name: "the transaction failed",
    arrange: ({ testnet }) => {
      testnet.rpc.set(fixture.transactionHash, {
        successful: false,
        ledger: fixture.ledger,
        envelope: fixture.envelope,
        charged: Option.none(),
      });
    },
    tag: "CreationRejected",
    reason: "failed",
  },
  {
    name: "the claimed ledger differs",
    arrange: (target) => {
      target.claim = { ...target.claim, ledger: fixture.ledger + 1 };
    },
    tag: "CreationRejected",
    reason: "ledger",
  },
  {
    name: "the envelope is not a transaction",
    arrange: ({ testnet }) => {
      testnet.rpc.set(fixture.transactionHash, {
        successful: true,
        ledger: fixture.ledger,
        envelope: "AAAA",
        charged: Option.none(),
      });
    },
    tag: "CreationRejected",
    reason: "envelope",
  },
  {
    name: "the envelope is not the claimed transaction",
    arrange: (target) => {
      const transactionHash = "cd".repeat(32);

      target.claim = { ...target.claim, transactionHash };
      target.testnet.rpc.set(transactionHash, {
        successful: true,
        ledger: fixture.ledger,
        envelope: fixture.envelope,
        charged: Option.none(),
      });
    },
    tag: "CreationRejected",
    reason: "hash",
  },
  {
    name: "another deployer sends a copy",
    arrange: (target) =>
      submit(target, {
        source: OTHER_PAYER,
        operation: creation({ deployer: OTHER_PAYER }),
      }),
    tag: "CreationRejected",
    reason: "source",
  },
  {
    name: "the sponsor pays for another deployer's copy",
    arrange: (target) =>
      submit(target, { operation: creation({ deployer: OTHER_PAYER }) }),
    tag: "CreationRejected",
    reason: "deployer",
  },
  {
    name: "the transaction creates no contract",
    arrange: (target) =>
      submit(target, {
        operation: Operation.bumpSequence({ bumpTo: "2" }),
      }),
    tag: "CreationRejected",
    reason: "operation",
  },
  {
    name: "the transaction does more than create the account",
    arrange: (target) =>
      submit(target, {
        followedBy: [Operation.bumpSequence({ bumpTo: "2" })],
      }),
    tag: "CreationRejected",
    reason: "operation",
  },
  {
    name: "the credential ID differs",
    arrange: (target) => {
      target.claim = {
        ...target.claim,
        credentialId: base64Url(new Uint8Array(32).fill(7)),
      };
    },
    tag: "CreationRejected",
    reason: "salt",
  },
  {
    name: "the account was born with other code",
    arrange: (target) =>
      submit(target, { operation: creation({ wasmHash: OTHER_CODE }) }),
    tag: "CreationRejected",
    reason: "code",
  },
  {
    name: "the public key differs",
    arrange: (target) => {
      target.claim = {
        ...target.claim,
        publicKey: base64Url(OTHER_PUBLIC_KEY),
      };
    },
    tag: "CreationRejected",
    reason: "constructor",
  },
  {
    name: "the constructor adds a signer",
    arrange: (target) =>
      submit(target, {
        operation: creation({
          args: constructorArgs([originalSigner, signer(OTHER_PUBLIC_KEY)]),
        }),
      }),
    tag: "CreationRejected",
    reason: "constructor",
  },
  {
    name: "the constructor adds a policy",
    arrange: (target) =>
      submit(target, {
        operation: creation({
          args: constructorArgs(
            [originalSigner],
            [
              new xdr.ScMapEntry({
                key: Address.fromString(fixture.verifier).toScVal(),
                val: xdr.ScVal.scvVoid(),
              }),
            ],
          ),
        }),
      }),
    tag: "CreationRejected",
    reason: "constructor",
  },
  {
    name: "the live account was upgraded",
    arrange: ({ testnet }) => {
      testnet.executables.set(fixture.account, OTHER_CODE);
    },
    tag: "AccountRejected",
    reason: "code",
  },
  {
    name: "the live account has a second rule",
    arrange: ({ testnet }) => {
      testnet.views.set("get_context_rules_count", xdr.ScVal.scvU32(2));
    },
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the live signer changed",
    arrange: (target) =>
      changeRule(
        target,
        "signers",
        xdr.ScVal.scvVec([signer(OTHER_PUBLIC_KEY)]),
      ),
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the live signer is verified by a classic account",
    arrange: (target) =>
      changeRule(
        target,
        "signers",
        xdr.ScVal.scvVec([
          xdr.ScVal.scvVec([
            xdr.ScVal.scvSymbol("External"),
            Address.fromString(OTHER_PAYER).toScVal(),
            xdr.ScVal.scvBytes(OTHER_PUBLIC_KEY),
          ]),
        ]),
      ),
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the live rule is not a rule",
    arrange: ({ testnet }) => {
      testnet.views.set("get_context_rule", xdr.ScVal.scvVoid());
    },
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the live rule expires",
    arrange: (target) =>
      changeRule(target, "valid_until", xdr.ScVal.scvU32(9_000_000)),
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the live rule gained a policy",
    arrange: (target) =>
      changeRule(
        target,
        "policies",
        xdr.ScVal.scvVec([Address.fromString(fixture.verifier).toScVal()]),
      ),
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the credential ID is too long to store",
    arrange: (target) => {
      target.claim = {
        ...target.claim,
        credentialId: base64Url(new Uint8Array(192)),
      };
    },
    tag: "SchemaError",
  },
  {
    name: "the public key is compressed",
    arrange: (target) => {
      target.claim = {
        ...target.claim,
        publicKey: base64Url(new Uint8Array(33).fill(2)),
      };
    },
    tag: "SchemaError",
  },
];

describe("account creation evidence", () => {
  it.effect("reconstructs the address and constructor hash of testnet", () =>
    Effect.gen(function* () {
      const accepted = yield* verify(world());

      assert.deepStrictEqual(
        yield* Schema.encodeEffect(CreationEvidence)(accepted),
        evidence,
      );
    }),
  );

  it.effect("finds a creation RPC no longer holds in Horizon", () =>
    Effect.gen(function* () {
      const target = world();

      for (const [hash, transaction] of target.testnet.rpc) {
        target.testnet.history.set(hash, transaction);
      }

      target.testnet.rpc.clear();

      const accepted = yield* verify(target);

      assert.strictEqual(accepted.account, fixture.account);
    }),
  );

  it.effect.each(refusals)("refuses when $name", ({ arrange, tag, reason }) =>
    Effect.gen(function* () {
      const target = world();

      arrange(target);

      const refusal = yield* Effect.flip(verify(target));

      assert.deepInclude(refusal, { _tag: tag });
      assert.strictEqual(
        "reason" in refusal ? refusal.reason : undefined,
        reason,
      );
    }),
  );
});
