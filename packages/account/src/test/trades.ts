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
import { Schema } from "effect";
import { signerToScVal } from "smart-account-kit";

import { CreationEvidence, deriveAccount } from "../creation.ts";
import type { Passkey } from "../credential.ts";
import { fakeFetch, type FakeRpc, type Invocation } from "../fake-rpc.ts";
import fixture from "../fixtures/signed-trades.json" with { type: "json" };
import { AccountRelease } from "../release.ts";
import {
  isOwnerTrade,
  type SignedTerms,
  tradeArgs,
  TradeIntent,
  TradeOrder,
} from "../trade.ts";
import { type Withdrawal, withdrawalArgs } from "../withdrawal.ts";

const ACCOUNT_CODE =
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

const VERIFIER_CODE =
  "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76";

export const MARKET_CODE =
  "3b4b313993f0fb385fb3a1ed611f2dbcf5033b56499b1bb81fefd5f1e9347e10";

const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

export const FACTORY =
  "CB2RVHXSWI6OTAD3KJGCUHPLHNR2GIK5U26LNV6AX4FVHZERB4XV2FXW";

export const RP_ID = "sign.delfos.example";

export const RP_ORIGIN = `https://${RP_ID}`;

export const NOW = 1_800_000_000n;

const SEQUENCE = 1_000;

const CREATION_LEDGER = 900;

const id = (name: string) => hash(new TextEncoder().encode(name));

export const sponsorKeys = Keypair.fromRawEd25519Seed(id("delfos sponsor"));

const sponsor = sponsorKeys.publicKey();

export const market = StrKey.encodeContract(id("delfos test market"));

export const otherContract = StrKey.encodeContract(id("another contract"));

export const release = Schema.decodeSync(AccountRelease)({
  accountWasmHash: ACCOUNT_CODE,
  verifier: {
    address: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
    wasmHash: VERIFIER_CODE,
  },
  sponsor,
  relyingPartyId: RP_ID,
  exclusiveRelyingPartyControl: true,
});

export const struct = (fields: Array<[string, xdr.ScVal]>) =>
  xdr.ScVal.scvMap(
    fields.map(
      ([key, val]) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val }),
    ),
  );

const u128 = (value: string) => nativeToScVal(BigInt(value), { type: "u128" });

export const u64 = (value: bigint) => nativeToScVal(value, { type: "u64" });

export const i128 = (value: string) =>
  nativeToScVal(BigInt(value), { type: "i128" });

const symbol = (name: string) => xdr.ScVal.scvSymbol(name);

const vec = (...values: Array<xdr.ScVal>) => xdr.ScVal.scvVec(values);

export const quoted = (
  output: [string, string],
  fee: string,
  expiresAt = NOW + 30n,
) =>
  struct([
    ["expires_at", u64(expiresAt)],
    ["fee", u128(fee)],
    [output[0], u128(output[1])],
  ]);

export const invocation = (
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

export const payment = (
  from: xdr.ScVal | undefined,
  to: string,
  amount: xdr.ScVal | undefined,
) =>
  invocation(USDC, "transfer", [
    from ?? xdr.ScVal.scvVoid(),
    Address.fromString(to).toScVal(),
    amount ?? xdr.ScVal.scvVoid(),
  ]);

export const marketCall = ({ contract, method, args }: Invocation) =>
  invocation(
    contract,
    method,
    args,
    method === "buy" ? [payment(args[0], contract, args[2])] : [],
  );

export const credentials = (address: string, nonce: bigint) =>
  new xdr.SorobanAddressCredentials({
    address: Address.fromString(address).toScAddress(),
    nonce,
    signatureExpirationLedger: 0,
    signature: xdr.ScVal.scvVoid(),
  });

export function quotedTrade(action: "buy" | "sell") {
  const { intent, fee } = fixture.trades[action];
  const quote = Schema.decodeUnknownSync(TradeIntent)(intent);
  const { market, outcome, amount } = quote;

  return {
    order: TradeOrder.make({ market, action, outcome, amount }),
    quoted: { intent: quote, fee: BigInt(fee) },
  };
}

export function testTrader(owner: Passkey) {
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
        constructorArgs: derived.constructorArgs,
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

  const rule = struct([
    ["context_type", vec(xdr.ScVal.scvSymbol("Default"))],
    ["id", xdr.ScVal.scvU32(0)],
    ["name", xdr.ScVal.scvString("multisig")],
    ["policies", vec()],
    ["policy_ids", vec()],
    ["signer_ids", vec(xdr.ScVal.scvU32(0))],
    ["signers", vec(signerToScVal(derived.signer))],
    ["valid_until", xdr.ScVal.scvVoid()],
  ]);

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
    ]),
    shared: new Map([[market, { publisher: FACTORY, code: MARKET_CODE }]]),
    sequences: new Map(),
    creation: { ledger: CREATION_LEDGER, envelope: creation.toXdr() },
    oldestCloseTime: NOW - 86_400n,
    simulated: () => ({ error: "HostError" }),
    restored: () => ({ error: "HostError" }),
    submit: () => ({ status: "PENDING" }),
    sent: [],
    enforced: [],
    landed: new Map(),
    history: new Map(),
    events: [],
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

  return { authorized, derived, evidence, world };
}

export function browserTrader(owner: Passkey) {
  const { evidence, world } = testTrader(owner);
  const chain = world();
  const held = { cash: 100_000_000n, Yes: 30_000_001n, No: 0n };

  const showHoldings = () => {
    chain.views.set("balance", i128(String(held.cash)));
    chain.views.set(
      "position",
      struct([
        ["no", u128(String(held.No))],
        ["yes", u128(String(held.Yes))],
      ]),
    );
  };

  const emit = (name: string, contract: string, value: xdr.ScVal) =>
    chain.events.push({
      contract,
      ledger: chain.sequence,
      topics: [symbol(name), Address.fromString(evidence.account).toScVal()],
      value,
    });

  const finish = (result: "Yes" | "No" | "Void") =>
    chain.views.set(
      "state",
      struct([["finality", vec(symbol("Final"), vec(symbol(result)))]]),
    );

  const payWinner = () => {
    const paid = held.Yes;

    held.cash += paid;
    held.Yes = 0n;
    showHoldings();
    emit("redeemed", market, struct([["paid", i128(String(paid))]]));
  };

  const land = ({ intent, authorization }: SignedTerms, bonus = 0n) => {
    const { market: contract, action, outcome, amount } = intent;
    const output = intent.minOut + bonus;

    const transaction = new TransactionBuilder(new Account(sponsor, "1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract,
          function: action,
          args: tradeArgs(evidence.account, intent),
          auth: [
            xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64"),
          ],
        }),
      )
      .setTimeout(0)
      .build();

    const hash = xdr.encodeBytes(transaction.hash(), "hex");

    if (chain.landed.has(hash)) return hash;

    held.cash += action === "buy" ? -amount : output;
    held[outcome] += action === "buy" ? output : -amount;
    showHoldings();

    if (action === "buy") emit("bought", contract, xdr.ScVal.scvVoid());

    chain.landed.set(hash, {
      status: "SUCCESS",
      envelope: transaction.toXdr(),
      returned: nativeToScVal(output, {
        type: action === "buy" ? "u128" : "i128",
      }),
    });

    return hash;
  };

  const landWithdrawal = (withdrawal: Withdrawal, authorization: string) => {
    const transaction = new TransactionBuilder(new Account(sponsor, "1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: USDC,
          function: "transfer",
          args: withdrawalArgs(evidence.account, withdrawal),
          auth: [
            xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64"),
          ],
        }),
      )
      .setTimeout(0)
      .build();

    const hash = xdr.encodeBytes(transaction.hash(), "hex");

    held.cash -= withdrawal.amount;
    showHoldings();
    chain.landed.set(hash, {
      status: "SUCCESS",
      envelope: transaction.toXdr(),
    });

    return hash;
  };

  showHoldings();
  chain.views.set("state", struct([["finality", vec(symbol("Open"))]]));

  return {
    rpc: fakeFetch(chain),
    land,
    landWithdrawal,
    finish,
    payWinner,
    isAuthorized: (authorization: string, intent: TradeIntent) =>
      isOwnerTrade(
        xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64"),
        evidence.account,
        intent,
      ),
    evidence,
    round: { market, end: NOW + 300n, opening: 9876100000000000000n },
  };
}
