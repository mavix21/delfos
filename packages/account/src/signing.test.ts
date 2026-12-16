import { assert, describe, it } from "@effect/vitest";
import {
  Account,
  Address,
  BASE_FEE,
  hash,
  Keypair,
  nativeToScVal,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";
import { createWebAuthnSigner, signerToScVal } from "smart-account-kit";
import { afterEach, beforeEach, vi } from "vitest";

import { CreationEvidence, deriveAccount } from "./creation.ts";
import { type TradeFault, TradeRejected } from "./errors.ts";
import { fakeFetch, type FakeRpc, type Invocation } from "./fake-rpc.ts";
import fixture from "./fixtures/signed-trades.json" with { type: "json" };
import { Ledger } from "./ledger.ts";
import { AccountRelease, ContractId } from "./release.ts";
import { connectTrader, type Passkeys } from "./signing.ts";
import { softwarePasskey } from "./software-passkey.ts";

const ACCOUNT_CODE =
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

const VERIFIER_CODE =
  "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76";

const MARKET_CODE =
  "3b4b313993f0fb385fb3a1ed611f2dbcf5033b56499b1bb81fefd5f1e9347e10";

const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const FACTORY = "CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW";

const RP_ID = "sign.delfos.example";

const NOW = 1_800_000_000n;

const SEQUENCE = 1_000;

const CREATION_LEDGER = 900;

const id = (name: string) => hash(new TextEncoder().encode(name));

const sponsor = Keypair.fromRawEd25519Seed(id("delfos sponsor")).publicKey();

const market = StrKey.encodeContract(id("delfos test market"));

const otherContract = StrKey.encodeContract(id("another contract"));

const release = Schema.decodeSync(AccountRelease)({
  accountWasmHash: ACCOUNT_CODE,
  verifier: {
    address: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
    wasmHash: VERIFIER_CODE,
  },
  sponsor,
  relyingPartyId: RP_ID,
  exclusiveRelyingPartyControl: true,
});

const passkey = softwarePasskey(RP_ID);

const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const owner = {
  credentialId: bytes(passkey.credentialId),
  publicKey: bytes(passkey.publicKey),
};

const derived = deriveAccount(release, owner);

const creation = new TransactionBuilder(new Account(sponsor, "1"), {
  fee: BASE_FEE,
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(
    Operation.createCustomContract({
      address: Address.fromString(sponsor),
      wasmHash: xdr.decodeBytes(ACCOUNT_CODE, "hex"),
      salt: derived.salt,
      constructorArgs: [
        xdr.ScVal.scvVec([signerToScVal(derived.signer)]),
        xdr.ScVal.scvMap([]),
      ],
    }),
  )
  .setTimeout(0)
  .build();

const evidence = CreationEvidence.make({
  ...owner,
  transactionHash: xdr.encodeBytes(creation.hash(), "hex"),
  ledger: CREATION_LEDGER,
  account: derived.account,
  accountWasmHash: ACCOUNT_CODE,
  constructorArgsHash: derived.constructorArgsHash,
});

const struct = (fields: Array<[string, xdr.ScVal]>) =>
  xdr.ScVal.scvMap(
    fields.map(
      ([key, val]) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val }),
    ),
  );

const u128 = (value: string) => nativeToScVal(BigInt(value), { type: "u128" });

const u64 = (value: bigint) => nativeToScVal(value, { type: "u64" });

const i128 = (value: string) => nativeToScVal(BigInt(value), { type: "i128" });

const vec = (...values: Array<xdr.ScVal>) => xdr.ScVal.scvVec(values);

const rule = struct([
  ["context_type", vec(xdr.ScVal.scvSymbol("Default"))],
  ["id", xdr.ScVal.scvU32(0)],
  ["name", xdr.ScVal.scvString("multisig")],
  ["policies", vec()],
  ["policy_ids", vec()],
  ["signer_ids", vec(xdr.ScVal.scvU32(0))],
  [
    "signers",
    vec(
      signerToScVal(
        createWebAuthnSigner(
          release.verifier.address,
          owner.publicKey,
          owner.credentialId,
        ),
      ),
    ),
  ],
  ["valid_until", xdr.ScVal.scvVoid()],
]);

const quoted = (output: [string, string], fee: string, expiresAt = NOW + 30n) =>
  struct([
    ["expires_at", u64(expiresAt)],
    ["fee", u128(fee)],
    [output[0], u128(output[1])],
  ]);

const invocation = (
  contract: string,
  method: string,
  args: ReadonlyArray<xdr.ScVal>,
  calls: Array<xdr.SorobanAuthorizedInvocation> = [],
) =>
  new xdr.SorobanAuthorizedInvocation({
    function:
      xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contract).toScAddress(),
          functionName: method,
          args: [...args],
        }),
      ),
    subInvocations: calls,
  });

const payment = (
  from: xdr.ScVal | undefined,
  to: string,
  amount: xdr.ScVal | undefined,
) =>
  invocation(USDC, "transfer", [
    from ?? xdr.ScVal.scvVoid(),
    Address.fromString(to).toScVal(),
    amount ?? xdr.ScVal.scvVoid(),
  ]);

const marketCall = ({ contract, method, args }: Invocation) =>
  invocation(
    contract,
    method,
    args,
    method === "buy" ? [payment(args[0], contract, args[2])] : [],
  );

const credentials = (address: string, nonce: bigint) =>
  new xdr.SorobanAddressCredentials({
    address: Address.fromString(address).toScAddress(),
    nonce,
    signatureExpirationLedger: 0,
    signature: xdr.ScVal.scvVoid(),
  });

const authorized = (
  rootInvocation: xdr.SorobanAuthorizedInvocation,
  nonce = 1_001n,
) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      credentials(derived.account, nonce),
    ),
    rootInvocation,
  });

const world = (): FakeRpc => ({
  sequence: SEQUENCE,
  closeTime: NOW,
  creationReads: Number.POSITIVE_INFINITY,
  executables: new Map([
    [release.verifier.address, VERIFIER_CODE],
    [derived.account, ACCOUNT_CODE],
    [market, MARKET_CODE],
  ]),
  creation: { ledger: CREATION_LEDGER, envelope: creation.toXdr() },
  views: new Map<string, xdr.ScVal>([
    ["get_context_rules_count", xdr.ScVal.scvU32(1)],
    ["get_context_rule", rule],
    [`${FACTORY}.is_market`, xdr.ScVal.scvBool(true)],
    ["config", struct([["cutoff", u64(NOW + 300n)]])],
    [
      "quote_buy",
      quoted(
        ["shares_out", fixture.trades.buy.intent.minOut],
        fixture.trades.buy.fee,
      ),
    ],
    [
      "quote_sell",
      quoted(
        ["usdc_out", fixture.trades.sell.intent.minOut],
        fixture.trades.sell.fee,
      ),
    ],
  ]),
  record: (call) => [
    authorized(marketCall(call), call.method === "buy" ? 1_001n : 1_002n),
  ],
});

let chain = world();

beforeEach(() => {
  chain = world();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const order = {
  market,
  action: "buy",
  outcome: "Yes",
  amount: fixture.trades.buy.intent.amount,
} as const;

const trader = (passkeys: Passkeys = passkey.passkeys()) =>
  connectTrader(release, evidence, passkeys);

const prepared = (passkeys?: Passkeys) =>
  trader(passkeys).pipe(Effect.flatMap(({ prepare }) => prepare(order)));

const recordedInstead = (
  entries: (call: Invocation) => Array<xdr.SorobanAuthorizationEntry>,
) => {
  chain.record = entries;
};

const refusals: ReadonlyArray<{
  readonly name: string;
  readonly arrange: () => void;
  readonly tag: "TradeRejected" | "AccountRejected";
  readonly reason: TradeFault | "rule";
}> = [
  {
    name: "the factory does not list the market",
    arrange: () => {
      chain.views.set(`${FACTORY}.is_market`, xdr.ScVal.scvBool(false));
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the market runs other code",
    arrange: () => {
      chain.executables.set(market, "ab".repeat(32));
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the quote has already expired",
    arrange: () => {
      chain.closeTime = NOW + 30n;
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote outlives the market",
    arrange: () => {
      chain.views.set("config", struct([["cutoff", u64(NOW + 29n)]]));
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote gives nothing back",
    arrange: () => {
      chain.views.set("quote_buy", quoted(["shares_out", "0"], "0"));
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the market quotes nothing",
    arrange: () => {
      chain.views.delete("quote_buy");
    },
    tag: "TradeRejected",
    reason: "refused",
  },
  {
    name: "the ledger refuses the trade",
    arrange: () => recordedInstead(() => []),
    tag: "TradeRejected",
    reason: "refused",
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
    name: "the payment is larger than the order",
    arrange: () =>
      recordedInstead(({ contract, method, args }) => [
        authorized(
          invocation(contract, method, args, [
            payment(args[0], contract, i128("20000001")),
          ]),
        ),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the payment goes elsewhere",
    arrange: () =>
      recordedInstead(({ contract, method, args }) => [
        authorized(
          invocation(contract, method, args, [
            payment(args[0], otherContract, args[2]),
          ]),
        ),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the recorded minimum differs from the quote",
    arrange: () =>
      recordedInstead(({ contract, method, args }) => [
        authorized(
          marketCall({
            contract,
            method,
            args: args.with(3, i128("1")),
          }),
        ),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "a second call asks for authority",
    arrange: () =>
      recordedInstead((call) => [
        authorized(marketCall(call)),
        authorized(marketCall(call), 2_000n),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the entry has legacy credentials",
    arrange: () =>
      recordedInstead((call) => [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
            credentials(derived.account, 1_001n),
          ),
          rootInvocation: marketCall(call),
        }),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the entry is for another account",
    arrange: () =>
      recordedInstead((call) => [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
            credentials(otherContract, 1_001n),
          ),
          rootInvocation: marketCall(call),
        }),
      ]),
    tag: "TradeRejected",
    reason: "authorization",
  },
];

const unwantedPrompt = () => {
  throw new Error("The passkey must not be asked");
};

const lapses: ReadonlyArray<{
  readonly name: string;
  readonly duringPrompt?: () => void;
  readonly beforeConfirm?: () => void;
  readonly reason: string;
}> = [
  {
    name: "the quote expires before the customer confirms",
    duringPrompt: unwantedPrompt,
    beforeConfirm: () => {
      chain.closeTime = NOW + 30n;
    },
    reason: "quote",
  },
  {
    name: "the quote expires while the passkey sheet is open",
    duringPrompt: () => {
      chain.closeTime = NOW + 30n;
    },
    reason: "quote",
  },
  {
    name: "the customer cancels the passkey sheet",
    duringPrompt: () => {
      throw new DOMException("cancelled", "NotAllowedError");
    },
    reason: "cancelled",
  },
  {
    name: "the passkey fails",
    duringPrompt: () => {
      throw new DOMException("broken", "UnknownError");
    },
    reason: "signing",
  },
];

describe("owner-signed trades", () => {
  it.effect.each(["buy", "sell"] as const)(
    "signs the exact %s the contracts accept",
    (action) =>
      Effect.gen(function* () {
        const { account, prepare } = yield* trader();
        const expected = fixture.trades[action];

        const offer = yield* prepare({
          market,
          action,
          outcome: "Yes",
          amount: expected.intent.amount,
        });

        const signed = yield* offer.confirm;

        assert.deepStrictEqual(
          {
            account,
            market,
            verifier: release.verifier.address,
            keyData: passkey.keyData,
            fee: String(offer.fee),
            ...signed,
          },
          {
            account: fixture.account,
            market: fixture.market,
            verifier: fixture.verifier,
            keyData: fixture.keyData,
            ...expected,
          },
        );
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect.each(refusals)(
    "never offers a confirmation when $name",
    ({ arrange, tag, reason }) =>
      Effect.gen(function* () {
        const { prepare } = yield* trader();

        arrange();

        const refusal = yield* Effect.flip(prepare(order));

        assert.deepInclude(refusal, { _tag: tag });
        assert.strictEqual(
          "reason" in refusal ? refusal.reason : undefined,
          reason,
        );
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect.each(lapses)(
    "signs nothing when $name",
    ({ beforeConfirm, duringPrompt, reason }) =>
      Effect.gen(function* () {
        const offer = yield* prepared(passkey.passkeys(duringPrompt));

        beforeConfirm?.();

        const refusal = yield* Effect.flip(offer.confirm);

        assert.instanceOf(refusal, TradeRejected);
        assert.strictEqual(refusal.reason, reason);
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("never connects when the creation history disappears", () =>
    Effect.gen(function* () {
      chain.creationReads = 1;

      const refusal = yield* Effect.flip(trader());

      assert.deepInclude(refusal, { reason: "connection" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("refuses evidence that names another account", () =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        connectTrader(
          release,
          { ...evidence, account: ContractId.make(otherContract) },
          passkey.passkeys(),
        ),
      );

      assert.deepInclude(refusal, { reason: "connection" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("uses a confirmation only once", () =>
    Effect.gen(function* () {
      let prompt = () => {};
      const offer = yield* prepared(passkey.passkeys(() => prompt()));

      yield* offer.confirm;
      prompt = unwantedPrompt;

      const refusal = yield* Effect.flip(offer.confirm);

      assert.deepInclude(refusal, { reason: "superseded" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("drops the earlier confirmation when the order changes", () =>
    Effect.gen(function* () {
      const { prepare } = yield* trader(passkey.passkeys(unwantedPrompt));
      const earlier = yield* prepare(order);

      yield* prepare({ ...order, outcome: "No" });

      const refusal = yield* Effect.flip(earlier.confirm);

      assert.deepInclude(refusal, { reason: "superseded" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );
});
