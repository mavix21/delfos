import { assert, describe, it } from "@effect/vitest";
import {
  Memo,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect } from "effect";
import { afterEach, beforeEach, vi } from "vitest";

import type { SubmissionFault } from "./errors.ts";
import { fakeFetch } from "./fake-rpc.ts";
import type { SubmissionRequest } from "./sponsored-operation.ts";
import { Submission, type UnsignedTransaction } from "./submission.ts";
import {
  INCLUSION_FEE,
  SEQUENCE,
  accountCreation,
  assemble,
  derived,
  footprint,
  read,
  ready,
  submission,
  submissionWorld,
  trade,
  treasuryPayment,
} from "./test/submissions.ts";
import { NOW, sponsorKeys } from "./test/trades.ts";

let chain = submissionWorld();

beforeEach(() => {
  chain = submissionWorld();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const approve = (
  request: typeof SubmissionRequest.Encoded,
  proposal: UnsignedTransaction,
  sequence = SEQUENCE,
) =>
  Submission.pipe(
    Effect.flatMap((service) => service.approve(request, sequence, proposal)),
  );

const approvable: ReadonlyArray<{
  readonly name: string;
  readonly request: typeof SubmissionRequest.Encoded;
  readonly arrange?: () => void;
}> = [
  {
    name: "an account creation",
    request: accountCreation,
    arrange: () => chain.executables.delete(derived.account),
  },
  { name: "an owner's trade", request: trade("sell") },
  {
    name: "a treasury payment",
    request: treasuryPayment,
  },
  {
    name: "a restore",
    request: trade("buy"),
    arrange: () => {
      chain.simulated = () => ({
        ...ready(),
        restorePreamble: {
          transactionData: footprint(0, "2"),
          minResourceFee: "5000",
        },
      });
      chain.restored = () => ready(footprint(0, "2"));
    },
  },
];

const edited = (
  proposal: UnsignedTransaction,
  edit: (builder: TransactionBuilder) => TransactionBuilder,
  fee = String(INCLUSION_FEE),
) => {
  const { transaction, data } = read(proposal.transaction);

  return edit(
    TransactionBuilder.cloneFrom(transaction, {
      fee,
      networkPassphrase: Networks.TESTNET,
    }).setSorobanData(data),
  )
    .build()
    .toXdr();
};

const signed = ({ transaction }: UnsignedTransaction) => {
  const envelope = TransactionBuilder.fromXdr(transaction, Networks.TESTNET);

  envelope.sign(sponsorKeys);

  return envelope.toXdr();
};

const withMemo = ({ transaction }: UnsignedTransaction) => {
  const envelope = read(transaction).transaction.toEnvelope();

  assert(envelope.type === "envelopeTypeTx");

  const { sourceAccount, fee, seqNum, cond, operations, ext } =
    envelope.value.tx;

  return xdr.TransactionEnvelope.envelopeTypeTx(
    new xdr.TransactionV1Envelope({
      tx: new xdr.Transaction({
        sourceAccount,
        fee,
        seqNum,
        cond,
        memo: Memo.text("extra").toXdrObject(),
        operations,
        ext,
      }),
      signatures: [],
    }),
  ).toXdr("base64");
};

const substitutions: ReadonlyArray<{
  readonly name: string;
  readonly alter: (proposal: UnsignedTransaction) => string;
  readonly reason?: SubmissionFault;
}> = [
  {
    name: "a memo",
    alter: withMemo,
  },
  {
    name: "a second operation",
    alter: (proposal) =>
      edited(proposal, (draft) =>
        draft.addOperation(Operation.bumpSequence({ bumpTo: "99" })),
      ),
  },
  {
    name: "another operation",
    alter: (proposal) =>
      edited(proposal, (draft) =>
        draft
          .clearOperations()
          .addOperation(Operation.bumpSequence({ bumpTo: "99" })),
      ),
  },
  {
    name: "an extra signer precondition",
    alter: (proposal) =>
      edited(proposal, (draft) => {
        draft.extraSigners = [sponsorKeys.publicKey()];

        return draft;
      }),
  },
  {
    name: "a higher inclusion bid",
    alter: (proposal) => edited(proposal, (draft) => draft, "2000"),
  },
  {
    name: "a longer validity",
    alter: (proposal) =>
      edited(proposal, (draft) => {
        draft.timebounds = {
          minTime: String(NOW),
          maxTime: String(NOW + 31n),
        };

        return draft;
      }),
  },
  {
    name: "no bound on the owner's signature",
    alter: (proposal) =>
      edited(proposal, (draft) => {
        draft.ledgerbounds = null;

        return draft;
      }),
  },
  { name: "a signature already attached", alter: signed },
  {
    name: "a resource fee above its ceiling",
    alter: (proposal) =>
      edited(proposal, (draft) =>
        draft.setSorobanData(
          new SorobanDataBuilder(
            xdr.SorobanTransactionData.fromXdr(
              read(proposal.transaction).data,
              "base64",
            ),
          )
            .setResourceFee(3_000_000)
            .build(),
        ),
      ),
    reason: "fee",
  },
];

describe("approving a transaction for its payer's signature", () => {
  it.effect.each(approvable)("approves $name", ({ request, arrange }) =>
    Effect.gen(function* () {
      arrange?.();
      const proposal = yield* assemble(request);

      const approved = yield* approve(request, proposal);

      assert.deepStrictEqual(approved, {
        ...proposal,
        hash: xdr.encodeBytes(
          read(proposal.transaction).transaction.hash(),
          "hex",
        ),
      });
    }).pipe(Effect.provide(submission)),
  );

  it.effect.each(substitutions)(
    "refuses a trade with $name",
    ({ alter, reason = "envelope" }) =>
      Effect.gen(function* () {
        const proposal = yield* assemble(trade("buy"));

        assert.strictEqual(
          edited(proposal, (draft) => draft),
          proposal.transaction,
        );

        const refusal = yield* Effect.flip(
          approve(trade("buy"), { ...proposal, transaction: alter(proposal) }),
        );

        assert.deepInclude(refusal, { reason });
      }).pipe(Effect.provide(submission)),
  );

  it.effect("refuses a sequence the payer did not reserve", () =>
    Effect.gen(function* () {
      const proposal = yield* assemble(trade("buy"));

      const refusal = yield* Effect.flip(
        approve(trade("buy"), proposal, SEQUENCE + 1n),
      );

      assert.deepInclude(refusal, { reason: "envelope" });
    }).pipe(Effect.provide(submission)),
  );

  it.effect("refuses a transaction assembled for another request", () =>
    Effect.gen(function* () {
      const proposal = yield* assemble(trade("buy"));

      const refusal = yield* Effect.flip(approve(trade("sell"), proposal));

      assert.deepInclude(refusal, { reason: "envelope" });
    }).pipe(Effect.provide(submission)),
  );
});
