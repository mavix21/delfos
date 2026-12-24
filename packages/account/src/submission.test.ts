import { assert, describe, it } from "@effect/vitest";
import { Address, hash, Networks, Operation, xdr } from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";
import { createWebAuthnSigner, signerToScVal } from "smart-account-kit";
import { afterEach, beforeEach, vi } from "vitest";

import { fakeFetch } from "./fake-rpc.ts";
import fixture from "./fixtures/signed-trades.json" with { type: "json" };
import { Ledger } from "./ledger.ts";
import type { Assertion } from "./software-passkey.ts";
import type { SubmissionRequest } from "./sponsored-operation.ts";
import { Submission } from "./submission.ts";
import {
  INCLUSION_FEE,
  RESOURCE_FEE,
  SEQUENCE,
  accountCreation,
  assemble,
  derived,
  footprint,
  ownerSigned,
  read,
  ready,
  submission,
  submissionWorld,
  trade,
  treasury,
  treasuryPayment,
} from "./test/submissions.ts";
import {
  FACTORY,
  NOW,
  RP_ID,
  i128,
  otherContract,
  payment,
  release,
  struct,
  u64,
} from "./test/trades.ts";

let chain = submissionWorld();

beforeEach(() => {
  chain = submissionWorld();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const newAccount = () => {
  chain.executables.delete(derived.account);
};

const invoked = (envelope: string) => {
  const { transaction, operation, data } = read(envelope);

  assert(operation.type === "invokeHostFunction");

  return {
    source: transaction.source,
    sequence: transaction.sequence,
    memo: transaction.memo.type,
    fee: transaction.fee,
    data,
    func: operation.func.toXdr("base64"),
    auth: (operation.auth ?? []).map((entry) => entry.toXdr("base64")),
  };
};

const contractCall = (entry: xdr.SorobanAuthorizedInvocation) => {
  assert(entry.function.type === "sorobanAuthorizedFunctionTypeContractFn");

  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    entry.function.contractFn,
  ).toXdr("base64");
};

const sourceAuthorized = (rootInvocation: xdr.SorobanAuthorizedInvocation) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  }).toXdr("base64");

const signedCall = (authorization: string) =>
  contractCall(
    xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64")
      .rootInvocation,
  );

const testCredit = payment(
  Address.fromString(treasury).toScVal(),
  derived.account,
  i128("100000000"),
);

const createArgs = new xdr.CreateContractArgsV2({
  contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(release.sponsor).toScAddress(),
      salt: derived.salt,
    }),
  ),
  executable: xdr.ContractExecutable.contractExecutableWasm(
    xdr.decodeBytes(release.accountWasmHash, "hex"),
  ),
  constructorArgs: [
    xdr.ScVal.scvVec([signerToScVal(derived.signer)]),
    xdr.ScVal.scvMap([]),
  ],
});

const operations = [
  {
    name: "account creation",
    request: accountCreation,
    arrange: newAccount,
    source: release.sponsor,
    validUntil: NOW + 30n,
    func: xdr.HostFunction.hostFunctionTypeCreateContractV2(createArgs).toXdr(
      "base64",
    ),
    auth: sourceAuthorized(
      new xdr.SorobanAuthorizedInvocation({
        function:
          xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
            createArgs,
          ),
        subInvocations: [],
      }),
    ),
  },
  {
    name: "owner-signed buy",
    request: trade("buy"),
    arrange: () => {},
    source: release.sponsor,
    validUntil: NOW + 29n,
    func: signedCall(fixture.trades.buy.authorization),
    auth: fixture.trades.buy.authorization,
  },
  {
    name: "owner-signed cash-out",
    request: trade("sell"),
    arrange: () => {},
    source: release.sponsor,
    validUntil: NOW + 29n,
    func: signedCall(fixture.trades.sell.authorization),
    auth: fixture.trades.sell.authorization,
  },
  {
    name: "treasury payment",
    request: treasuryPayment,
    arrange: () => {},
    source: treasury,
    validUntil: NOW + 30n,
    func: contractCall(testCredit),
    auth: sourceAuthorized(testCredit),
  },
];

const resigned = (
  change: (
    rules: xdr.ScMapEntry,
    signers: Array<xdr.ScMapEntry>,
  ) => Array<xdr.ScMapEntry>,
) => {
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(
    fixture.trades.buy.authorization,
    "base64",
  );

  assert(entry.credentials.type === "sorobanCredentialsAddressV2");

  const { address, nonce, signatureExpirationLedger, signature } =
    entry.credentials.addressV2;

  assert(signature.type === "scvMap");
  const [rules, signers] = signature.map ?? [];

  assert(rules && signers?.val.type === "scvMap");

  return new xdr.SorobanAuthorizationEntry({
    rootInvocation: entry.rootInvocation,
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address,
        nonce,
        signatureExpirationLedger,
        signature: xdr.ScVal.scvMap(change(rules, signers.val.map ?? [])),
      }),
    ),
  }).toXdr("base64");
};

const signersEntry = (signers: Array<xdr.ScMapEntry>) =>
  new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol("signers"),
    val: xdr.ScVal.scvMap(signers),
  });

const stranger = new xdr.ScMapEntry({
  key: signerToScVal(
    createWebAuthnSigner(
      release.verifier.address,
      new Uint8Array(65).fill(4),
      new Uint8Array([1]),
    ),
  ),
  val: xdr.ScVal.scvBytes(new Uint8Array([1])),
});

const changedBuy = (changed: { minOut?: string; expiresAt?: string }) => ({
  ...trade("buy"),
  quote: { ...trade("buy").quote, ...changed },
  intent: { ...trade("buy").intent, ...changed },
});

const requoted = (changed: {
  network?: string;
  account?: string;
  minOut?: string;
  expiresAt?: string;
}) => ({
  ...trade("buy"),
  quote: { ...trade("buy").quote, ...changed },
});

const restoring = (restored: typeof chain.restored) => () => {
  chain.simulated = () => ({
    ...ready(),
    restorePreamble: {
      transactionData: footprint(0, "2", RESOURCE_FEE, ["4"]),
      minResourceFee: String(RESOURCE_FEE),
    },
  });
  chain.restored = restored;
};

type Refusal = {
  readonly name: string;
  readonly request?: typeof SubmissionRequest.Encoded;
  readonly arrange?: () => void;
  readonly tag:
    | "SubmissionRejected"
    | "TradeRejected"
    | "AccountRejected"
    | "LedgerUnavailable";
  readonly reason?: string;
};

const refusals: ReadonlyArray<Refusal> = [
  {
    name: "the minimum output changes after signing",
    request: changedBuy({ minOut: "1" }),
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "the expiry changes after signing",
    request: changedBuy({ expiresAt: String(NOW + 60n) }),
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "the signed minimum is below the original quote",
    request: requoted({ minOut: "39215572" }),
    tag: "SubmissionRejected",
    reason: "terms",
  },
  {
    name: "the signed expiry outlives the original quote",
    request: requoted({ expiresAt: String(NOW + 29n) }),
    tag: "SubmissionRejected",
    reason: "terms",
  },
  {
    name: "the quote was issued to another account",
    request: requoted({ account: otherContract }),
    tag: "SubmissionRejected",
    reason: "terms",
  },
  {
    name: "the quote was issued on another network",
    request: requoted({ network: Networks.PUBLIC }),
    tag: "SubmissionRejected",
    reason: "terms",
  },
  {
    name: "another signer is added",
    request: {
      ...trade("buy"),
      authorization: resigned((rules, signers) => [
        rules,
        signersEntry([...signers, stranger]),
      ]),
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "another signer replaces the owner",
    request: {
      ...trade("buy"),
      authorization: resigned((rules) => [rules, signersEntry([stranger])]),
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "the context rules change",
    request: {
      ...trade("buy"),
      authorization: resigned((rules, signers) => [
        new xdr.ScMapEntry({
          key: rules.key,
          val: xdr.ScVal.scvVec([xdr.ScVal.scvU32(1), xdr.ScVal.scvU32(1)]),
        }),
        signersEntry(signers),
      ]),
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "the signature has expired",
    arrange: () => {
      chain.sequence = 1_060;
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  ...[trade("buy"), trade("sell")].map<Refusal>((request) => ({
    name: `the ${request.intent.action} signature outlives its allowed window`,
    request,
    arrange: () => {
      chain.sequence = 997;
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  })),
  {
    name: "the quote has expired",
    arrange: () => {
      chain.closeTime = NOW + 30n;
    },
    tag: "SubmissionRejected",
    reason: "quote",
  },
  {
    name: "the quote expires during simulation",
    arrange: () => {
      chain.simulated = () => {
        chain.closeTime = NOW + 30n;

        return ready();
      };
    },
    tag: "SubmissionRejected",
    reason: "quote",
  },
  {
    name: "the quote outlives the market",
    arrange: () => {
      chain.views.set("config", struct([["cutoff", u64(NOW + 29n)]]));
    },
    tag: "SubmissionRejected",
    reason: "quote",
  },
  {
    name: "the call asks for a second authority",
    arrange: () => {
      const { record } = chain;

      chain.record = (call) => [...record(call), ...record(call)];
    },
    tag: "SubmissionRejected",
    reason: "authorization",
  },
  {
    name: "the simulation fails",
    arrange: () => {
      chain.simulated = () => ({ error: "HostError" });
    },
    tag: "SubmissionRejected",
    reason: "simulation",
  },
  {
    name: "the simulation reserves less than its minimum resource fee",
    arrange: () => {
      chain.simulated = () => ({
        ...ready(),
        minResourceFee: String(RESOURCE_FEE + 1),
      });
    },
    tag: "SubmissionRejected",
    reason: "fee",
  },
  {
    name: "the simulation asks for more than an envelope can carry",
    arrange: () => {
      chain.simulated = () => ready(footprint(0, "1", 2 ** 32));
    },
    tag: "SubmissionRejected",
    reason: "fee",
  },
  {
    name: "the simulation reports no minimum resource fee",
    arrange: () => {
      chain.simulated = () => ({ ...ready(), minResourceFee: "" });
    },
    tag: "LedgerUnavailable",
  },
  {
    name: "the restore cannot be priced",
    arrange: restoring(() => ({ error: "HostError" })),
    tag: "SubmissionRejected",
    reason: "simulation",
  },
  {
    name: "the restore pricing changes what is restored",
    arrange: restoring(() => ({
      transactionData: footprint(0, "3"),
      minResourceFee: String(RESOURCE_FEE),
    })),
    tag: "SubmissionRejected",
    reason: "simulation",
  },
  {
    name: "the restore would cost more than 0.30 XLM",
    arrange: restoring(() => ({
      transactionData: footprint(0, "4", 3_000_000 - INCLUSION_FEE + 1, ["2"]),
      minResourceFee: String(RESOURCE_FEE),
    })),
    tag: "SubmissionRejected",
    reason: "fee",
  },
  {
    name: "the simulation returns no footprint",
    arrange: () => {
      chain.simulated = () => ({ minResourceFee: "0" });
    },
    tag: "LedgerUnavailable",
  },
  {
    name: "the factory does not list the market",
    arrange: () => {
      chain.views.set(`${FACTORY}.is_market`, xdr.ScVal.scvBool(false));
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the account gained a rule",
    arrange: () => {
      chain.views.set("get_context_rules_count", xdr.ScVal.scvU32(2));
    },
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the account to create already exists",
    request: accountCreation,
    tag: "SubmissionRejected",
    reason: "exists",
  },
  {
    name: "the treasury holds less than one credit",
    request: treasuryPayment,
    arrange: () => {
      chain.views.set("balance", i128("99999999"));
    },
    tag: "SubmissionRejected",
    reason: "inventory",
  },
];

const ceilings = [
  {
    name: "account creation",
    request: accountCreation,
    arrange: newAccount,
    ceiling: 5_000_000,
  },
  {
    name: "owner-signed trade",
    request: trade("sell"),
    arrange: () => {},
    ceiling: 3_000_000,
  },
  {
    name: "treasury payment",
    request: treasuryPayment,
    arrange: () => {},
    ceiling: 1_000_000,
  },
];

const assertions: ReadonlyArray<{
  readonly name: string;
  readonly altered: (honest: Assertion) => Assertion;
}> = [
  {
    name: "comes from another origin",
    altered: (honest) => ({ ...honest, origin: "https://delfos.example" }),
  },
  {
    name: "names another relying party",
    altered: (honest) => ({ ...honest, rpId: "delfos.example" }),
  },
  {
    name: "answers another challenge",
    altered: (honest) => ({
      ...honest,
      challenge: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(
        new Uint8Array(32),
      ),
    }),
  },
  {
    name: "was made for registration",
    altered: (honest) => ({ ...honest, type: "webauthn.create" }),
  },
  {
    name: "ran in a cross-origin frame",
    altered: (honest) => ({ ...honest, crossOrigin: true }),
  },
  {
    name: "ran inside another site",
    altered: (honest) => ({ ...honest, topOrigin: `https://${RP_ID}.evil` }),
  },
  {
    name: "lacks user presence",
    altered: (honest) => ({ ...honest, flags: honest.flags & ~0x01 }),
  },
  {
    name: "lacks user verification",
    altered: (honest) => ({ ...honest, flags: honest.flags & ~0x04 }),
  },
  {
    name: "claims a backup the credential cannot have",
    altered: (honest) => ({ ...honest, flags: honest.flags & ~0x08 }),
  },
  {
    name: "carries registration data",
    altered: (honest) => ({ ...honest, flags: honest.flags | 0x40 }),
  },
  {
    name: "was signed by another passkey",
    altered: (honest) => ({
      ...honest,
      secretKey: hash(new TextEncoder().encode("another passkey")),
    }),
  },
];

describe("transaction submission", () => {
  it.effect.each(operations)(
    "rebuilds the $name and keeps the simulated footprint",
    ({ request, arrange, source, validUntil, func, auth }) =>
      Effect.gen(function* () {
        arrange();

        const assembled = yield* assemble(request);

        const simulated = read(chain.enforced.at(-1) ?? "").operation;

        assert(simulated.type === "invokeHostFunction");
        assert.strictEqual(simulated.func.toXdr("base64"), func);
        assert.deepStrictEqual(
          simulated.auth?.map((entry) => entry.toXdr("base64")),
          [auth],
        );
        assert.deepStrictEqual(
          {
            tag: assembled._tag,
            payer: assembled.payer,
            proposed: assembled.fee,
            validUntil: assembled.validUntil,
            ...invoked(assembled.transaction),
          },
          {
            tag: "Operation",
            payer: source,
            proposed: BigInt(RESOURCE_FEE + INCLUSION_FEE),
            validUntil,
            source,
            sequence: String(SEQUENCE),
            memo: "none",
            fee: String(RESOURCE_FEE + INCLUSION_FEE),
            data: footprint(0, "1"),
            func,
            auth: [auth],
          },
        );
      }).pipe(Effect.provide(submission)),
  );

  it.effect.each(refusals)(
    "assembles nothing when $name",
    ({ request = trade("buy"), arrange, tag, reason }) =>
      Effect.gen(function* () {
        arrange?.();

        const refusal = yield* Effect.flip(assemble(request));

        assert.deepInclude(refusal, { _tag: tag });
        assert.strictEqual(
          "reason" in refusal ? refusal.reason : undefined,
          reason,
        );
      }).pipe(Effect.provide(submission)),
  );

  it.effect.each(ceilings)(
    "proposes a $name only up to $ceiling stroops",
    ({ request, arrange, ceiling }) =>
      Effect.gen(function* () {
        arrange();
        chain.simulated = () =>
          ready(footprint(0, "1", ceiling - INCLUSION_FEE));

        const highest = yield* assemble(request);

        chain.simulated = () =>
          ready(footprint(0, "1", ceiling - INCLUSION_FEE + 1));

        const refusal = yield* Effect.flip(assemble(request));

        assert.deepStrictEqual(
          { proposed: highest.fee, refusal: refusal._tag },
          { proposed: BigInt(ceiling), refusal: "SubmissionRejected" },
        );
        assert.deepInclude(refusal, { reason: "fee" });
      }).pipe(Effect.provide(submission)),
  );

  it.effect.each(assertions)(
    "refuses a passkey assertion that $name before paying for a restore",
    ({ altered }) =>
      Effect.gen(function* () {
        const request = yield* ownerSigned({ altered });

        restoring(chain.restored)();

        const refusal = yield* Effect.flip(assemble(request));

        assert.deepInclude(refusal, { reason: "assertion" });
        assert.deepStrictEqual(chain.enforced, []);
      }).pipe(Effect.provide(submission)),
  );

  it.effect("bounds a trade to the ledgers its signature covers", () =>
    Effect.gen(function* () {
      chain.sequence = 941;
      const signed = yield* ownerSigned();
      chain.sequence = 1_000;

      const { transaction } = yield* assemble(signed);

      assert.deepStrictEqual(read(transaction).transaction.ledgerBounds, {
        minLedger: 0,
        maxLedger: 1_002,
      });
    }).pipe(Effect.provide(submission)),
  );

  it.effect("restores archived entries before the trade is assembled", () =>
    Effect.gen(function* () {
      const priced = footprint(0, "4", 7_000, ["2"]);

      restoring(() => ({
        transactionData: priced,
        minResourceFee: "7000",
      }))();

      const restore = yield* assemble(trade("buy"));
      const restored = read(restore.transaction);

      assert.deepStrictEqual(
        {
          tag: restore._tag,
          fee: restore.fee,
          operation: restored.operation.type,
          data: restored.data,
        },
        {
          tag: "Restore",
          fee: BigInt(7_000 + INCLUSION_FEE),
          operation: Operation.restoreFootprint({}).body.type,
          data: priced,
        },
      );

      chain.simulated = () => ready();

      const retried = yield* assemble(trade("buy"), SEQUENCE + 1n);

      assert.strictEqual(retried._tag, "Operation");
      assert.deepStrictEqual(invoked(retried.transaction).auth, [
        fixture.trades.buy.authorization,
      ]);
    }).pipe(Effect.provide(submission)),
  );

  it.effect(
    "simulates again after a stale footprint and keeps the consent",
    () =>
      Effect.gen(function* () {
        yield* assemble(trade("buy"));
        chain.simulated = () => ready(footprint(0, "3"));

        const second = yield* assemble(trade("buy"), SEQUENCE + 1n);
        const { data, auth } = invoked(second.transaction);

        assert.deepStrictEqual(
          { data, auth },
          {
            data: footprint(0, "3"),
            auth: [fixture.trades.buy.authorization],
          },
        );
      }).pipe(Effect.provide(submission)),
  );

  it.effect("refuses one key for both payers", () =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        Submission.make({
          release,
          treasury: release.sponsor,
          inclusionFee: String(INCLUSION_FEE),
        }),
      );

      assert.strictEqual(refusal._tag, "SchemaError");
    }).pipe(Effect.provide(Ledger.testnet)),
  );
});
