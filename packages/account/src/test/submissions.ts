import { assert } from "@effect/vitest";
import {
  Address,
  Keypair,
  Networks,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Layer, Schema } from "effect";

import fixture from "../fixtures/signed-trades.json" with { type: "json" };
import { Ledger } from "../ledger.ts";
import { TreasuryId } from "../release.ts";
import { connectTrader, type QuotedTrade } from "../signing.ts";
import { type Assertion, softwarePasskey } from "../software-passkey.ts";
import { type SubmissionRequest, TEST_CREDIT } from "../sponsored-operation.ts";
import { Submission } from "../submission.ts";
import type { Withdrawal } from "../withdrawal.ts";
import {
  RP_ID,
  RP_ORIGIN,
  i128,
  market,
  quotedTrade,
  release,
  testTrader,
} from "./trades.ts";

const passkey = softwarePasskey(RP_ID);

const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const { authorized, derived, evidence, world } = testTrader({
  credentialId: bytes(passkey.credentialId),
  publicKey: bytes(passkey.publicKey),
});

const buy = quotedTrade("buy");

export const treasuryKeys = Keypair.fromRawEd25519Seed(
  new Uint8Array(32).fill(7),
);

export const treasury = TreasuryId.make(treasuryKeys.publicKey());

export const INCLUSION_FEE = 1_000;

export const submissionConfig = {
  release,
  treasury,
  inclusionFee: String(INCLUSION_FEE),
};

export const submission = Submission.layer(submissionConfig).pipe(
  Layer.provide(Ledger.testnet),
);

export const SEQUENCE = 42n;

export const RESOURCE_FEE = 5_000;

export const footprint = (
  archived: number,
  amount: string,
  resourceFee = RESOURCE_FEE,
  alsoWritten: ReadonlyArray<string> = [],
) =>
  new SorobanDataBuilder(
    new xdr.SorobanTransactionData({
      ext: xdr.SorobanTransactionDataExt.resourceExt(
        new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: [archived] }),
      ),
      resources: new xdr.SorobanResources({
        footprint: new xdr.LedgerFootprint({
          readOnly: [],
          readWrite: [amount, ...alsoWritten].map((written) =>
            xdr.LedgerKey.contractData(
              new xdr.LedgerKeyContractData({
                contract: Address.fromString(market).toScAddress(),
                key: i128(written),
                durability: xdr.ContractDataDurability.persistent,
              }),
            ),
          ),
        }),
        instructions: 1,
        diskReadBytes: 1,
        writeBytes: 1,
      }),
      resourceFee: xdr.Int64(resourceFee),
    }),
  )
    .build()
    .toXdr("base64");

export const ready = (data = footprint(0, "1")) => ({
  transactionData: data,
  minResourceFee: String(RESOURCE_FEE),
  results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXdr("base64") }],
});

export const archived = () => ({
  ...ready(),
  restorePreamble: {
    transactionData: footprint(0, "2"),
    minResourceFee: String(RESOURCE_FEE),
  },
});

export const restored = () => ready(footprint(0, "2"));

export function submissionWorld() {
  const chain = world();
  chain.simulated = () => ready();
  chain.views.set("balance", i128(String(TEST_CREDIT)));
  chain.sequences.set(release.sponsor, SEQUENCE).set(treasury, SEQUENCE);
  chain.restored = (data) => ({
    transactionData: data,
    minResourceFee: String(RESOURCE_FEE),
  });

  return chain;
}

export const creation = {
  credentialId: passkey.credentialId,
  publicKey: passkey.publicKey,
  transactionHash: evidence.transactionHash,
  ledger: evidence.ledger,
};

export const trade = (action: "buy" | "sell") => {
  const intent = {
    ...fixture.trades[action].intent,
    action,
    outcome: "Yes" as const,
  };

  return {
    _tag: "Trade" as const,
    creation,
    quote: { network: Networks.TESTNET, account: derived.account, ...intent },
    intent,
    authorization: fixture.trades[action].authorization,
  };
};

export const ownerSigned = ({
  altered,
  quoted = buy.quoted,
  duringPrompt,
}: {
  altered?: (honest: Assertion) => Assertion;
  quoted?: QuotedTrade;
  duringPrompt?: (() => void) | undefined;
} = {}) =>
  connectTrader(
    release,
    evidence,
    RP_ORIGIN,
    passkey.passkeys(duringPrompt, altered),
  ).pipe(
    Effect.flatMap(({ prepare }) => prepare(buy.order, quoted)),
    Effect.flatMap(({ confirm }) => confirm),
    Effect.map((signed) => {
      const purchase = trade("buy");

      return {
        ...purchase,
        ...signed,
        quote: { ...purchase.quote, ...signed.intent },
      };
    }),
    Effect.provide(Ledger.testnet),
  );

export const withdrawalSigned = (withdrawal: Withdrawal) =>
  connectTrader(release, evidence, RP_ORIGIN, passkey.passkeys()).pipe(
    Effect.flatMap(({ signWithdrawal }) => signWithdrawal(withdrawal)),
    Effect.map(({ authorization }) => ({
      _tag: "Withdrawal" as const,
      creation,
      withdrawal: {
        memo: String(withdrawal.memo),
        amount: String(withdrawal.amount),
      },
      authorization,
    })),
    Effect.provide(Ledger.testnet),
  );

export const accountCreation = {
  _tag: "AccountCreation" as const,
  credentialId: passkey.credentialId,
  publicKey: passkey.publicKey,
};

export const treasuryPayment = {
  _tag: "TreasuryPayment" as const,
  creation,
};

export const assemble = (
  request: typeof SubmissionRequest.Encoded,
  sequence = SEQUENCE,
) =>
  Submission.pipe(
    Effect.flatMap((service) => service.assemble(request, sequence)),
  );

export const send = (envelope: string) =>
  Submission.pipe(Effect.flatMap((service) => service.send(envelope)));

export const reconcile = (envelope: string) =>
  Submission.pipe(Effect.flatMap((service) => service.reconcile(envelope)));

export const read = (envelope: string) => {
  const transaction = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);

  assert.instanceOf(transaction, Transaction);
  const [operation] = transaction.operations;
  const body = transaction.toEnvelope();

  assert(body.type === "envelopeTypeTx" && operation);
  const { ext } = body.value.tx;

  return {
    transaction,
    operation,
    data:
      ext.type === "sorobanData" ? ext.value.toXdr("base64") : "no footprint",
  };
};

export { authorized, derived, passkey };
