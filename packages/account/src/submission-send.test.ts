import { assert, describe, it } from "@effect/vitest";
import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect } from "effect";
import { afterEach, beforeEach, vi } from "vitest";

import type { SubmissionFault } from "./errors.ts";
import { fakeFetch, type Landed } from "./fake-rpc.ts";
import { NetworkCharge, SubmissionStatus } from "./submission.ts";
import {
  SEQUENCE,
  assemble,
  read,
  reconcile,
  send,
  submission,
  submissionWorld,
  trade,
} from "./test/submissions.ts";
import { NOW, release } from "./test/trades.ts";

let chain = submissionWorld();

beforeEach(() => {
  chain = submissionWorld();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const badSequence = new xdr.TransactionResult({
  feeCharged: xdr.Int64(0),
  result: xdr.TransactionResultResult.txBadSeq(),
  ext: xdr.TransactionResultExt.v0(),
}).toXdr("base64");

const hashOf = (envelope: string) =>
  xdr.encodeBytes(read(envelope).transaction.hash(), "hex");

const CHARGED = 3_210n;

const land = (
  records: Map<string, Landed>,
  envelope: string,
  status: Landed["status"] = "SUCCESS",
  charged = CHARGED,
) => {
  records.set(hashOf(envelope), { status, envelope, charged });
};

const charged = NetworkCharge.Charged({ stroops: CHARGED });

const lostAcknowledgement = () => {
  throw new TypeError("connection reset");
};

const sends: ReadonlyArray<{
  readonly name: string;
  readonly arrange: (envelope: string) => void;
  readonly expected: (hash: string) => SubmissionStatus;
}> = [
  {
    name: "the network queues it",
    arrange: () => {},
    expected: (hash) => SubmissionStatus.Pending({ hash }),
  },
  {
    name: "the network already holds it",
    arrange: () => {
      chain.submit = () => ({ status: "DUPLICATE" });
    },
    expected: (hash) => SubmissionStatus.Duplicate({ hash }),
  },
  {
    name: "the network asks to retry later",
    arrange: () => {
      chain.submit = () => ({ status: "TRY_AGAIN_LATER" });
    },
    expected: (hash) => SubmissionStatus.Uncertain({ hash }),
  },
  {
    name: "the network rejects a still valid envelope",
    arrange: () => {
      chain.submit = () => ({ status: "ERROR", errorResultXdr: badSequence });
    },
    expected: (hash) =>
      SubmissionStatus.Uncertain({ hash, rejection: "txBadSeq" }),
  },
  {
    name: "a resend is rejected after the first send landed",
    arrange: (envelope) => {
      chain.submit = () => ({ status: "ERROR", errorResultXdr: badSequence });
      land(chain.landed, envelope);
    },
    expected: (hash) =>
      SubmissionStatus.Succeeded({ hash, ledger: 900, charge: charged }),
  },
  {
    name: "the acknowledgement is lost",
    arrange: () => {
      chain.submit = lostAcknowledgement;
    },
    expected: (hash) => SubmissionStatus.Uncertain({ hash }),
  },
  {
    name: "the acknowledgement is lost but the hash landed",
    arrange: (envelope) => {
      chain.submit = lostAcknowledgement;
      land(chain.landed, envelope);
    },
    expected: (hash) =>
      SubmissionStatus.Succeeded({ hash, ledger: 900, charge: charged }),
  },
];

const reconciliations: ReadonlyArray<{
  readonly name: string;
  readonly arrange: (envelope: string) => void;
  readonly expected: SubmissionStatus["_tag"];
  readonly charge?: NetworkCharge;
}> = [
  {
    name: "the ledger applied it",
    arrange: (envelope) => land(chain.landed, envelope),
    expected: "Succeeded",
    charge: charged,
  },
  {
    name: "the ledger failed it",
    arrange: (envelope) => land(chain.landed, envelope, "FAILED"),
    expected: "Failed",
    charge: charged,
  },
  {
    name: "RPC returns a successful transaction for another hash",
    arrange: (envelope) => {
      chain.landed.set(hashOf(envelope), {
        status: "SUCCESS",
        envelope: chain.creation.envelope,
        charged: CHARGED,
      });
    },
    expected: "Uncertain",
  },
  {
    name: "a fee bump includes the requested transaction",
    arrange: (envelope) => {
      const bumped = TransactionBuilder.buildFeeBumpTransaction(
        release.sponsor,
        "10000",
        read(envelope).transaction,
        Networks.TESTNET,
      );

      chain.landed.set(hashOf(envelope), {
        status: "SUCCESS",
        envelope: bumped.toXdr(),
        charged: CHARGED,
      });
    },
    expected: "Succeeded",
    charge: charged,
  },
  {
    name: "the ledger reports no charge for an included transaction",
    arrange: (envelope) => land(chain.landed, envelope, "SUCCESS", 0n),
    expected: "Succeeded",
    charge: NetworkCharge.Inconsistent({ stroops: 0n }),
  },
  {
    name: "the ledger reports a charge above the envelope's fee",
    arrange: (envelope) => land(chain.landed, envelope, "SUCCESS", 6_001n),
    expected: "Succeeded",
    charge: NetworkCharge.Inconsistent({ stroops: 6_001n }),
  },
  {
    name: "it can still be included",
    arrange: () => {
      chain.closeTime = NOW + 29n;
    },
    expected: "Pending",
  },
  {
    name: "its time bound passed without inclusion",
    arrange: () => {
      chain.closeTime = NOW + 30n;
    },
    expected: "Expired",
  },
  {
    name: "the RPC window no longer covers its validity",
    arrange: () => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
    },
    expected: "Uncertain",
  },
  {
    name: "its payer never used its sequence after its validity",
    arrange: () => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      chain.sequences.set(release.sponsor, SEQUENCE - 1n);
    },
    expected: "Expired",
  },
  {
    name: "only the network history still has it",
    arrange: (envelope) => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      land(chain.history, envelope, "FAILED");
    },
    expected: "Failed",
    charge: charged,
  },
  {
    name: "history returns a failed transaction for another hash",
    arrange: (envelope) => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      chain.history.set(hashOf(envelope), {
        status: "FAILED",
        envelope: chain.creation.envelope,
        charged: CHARGED,
      });
    },
    expected: "Uncertain",
  },
  {
    name: "history returns an unreadable envelope",
    arrange: (envelope) => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      chain.history.set(hashOf(envelope), {
        status: "SUCCESS",
        envelope: "invalid",
      });
    },
    expected: "Uncertain",
  },
  {
    name: "the network history omits the charge",
    arrange: (envelope) => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      chain.history.set(hashOf(envelope), { status: "SUCCESS", envelope });
    },
    expected: "Succeeded",
    charge: NetworkCharge.Missing(),
  },
];

const excessive = new SorobanDataBuilder().setResourceFee(3_000_000).build();

const unsendable: ReadonlyArray<{
  readonly name: string;
  readonly source: string;
  readonly minTime: number;
  readonly sorobanData?: xdr.SorobanTransactionData;
  readonly reason: SubmissionFault;
}> = [
  {
    name: "an envelope from another payer",
    source: Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(9)).publicKey(),
    minTime: Number(NOW),
    reason: "envelope",
  },
  {
    name: "an envelope that is valid from any time",
    source: release.sponsor,
    minTime: 0,
    reason: "envelope",
  },
  {
    name: "an envelope above its fee ceiling",
    source: release.sponsor,
    minTime: Number(NOW),
    sorobanData: excessive,
    reason: "fee",
  },
];

describe("sending and reconciling", () => {
  it.effect.each(sends)(
    "sends the exact envelope when $name",
    ({ arrange, expected }) =>
      Effect.gen(function* () {
        const { transaction } = yield* assemble(trade("buy"));

        arrange(transaction);

        const outcome = yield* send(transaction);

        assert.deepStrictEqual(outcome, expected(hashOf(transaction)));
        assert.deepStrictEqual(chain.sent, [transaction]);
      }).pipe(Effect.provide(submission)),
  );

  it.effect.each(reconciliations)(
    "reconciles a send by its hash when $name",
    ({ arrange, expected, charge }) =>
      Effect.gen(function* () {
        const { transaction } = yield* assemble(trade("buy"));

        arrange(transaction);

        const outcome = yield* reconcile(transaction);

        assert.deepStrictEqual(
          {
            tag: outcome._tag,
            hash: outcome.hash,
            charge: "charge" in outcome ? outcome.charge : undefined,
          },
          { tag: expected, hash: hashOf(transaction), charge },
        );
      }).pipe(Effect.provide(submission)),
  );

  it.effect("never sends an envelope whose time bound passed", () =>
    Effect.gen(function* () {
      const { transaction } = yield* assemble(trade("buy"));
      chain.closeTime = NOW + 30n;

      const outcome = yield* send(transaction);

      assert.strictEqual(outcome._tag, "Expired");
      assert.deepStrictEqual(chain.sent, []);
    }).pipe(Effect.provide(submission)),
  );

  it.effect.each(unsendable)(
    "never sends $name",
    ({ source, minTime, sorobanData, reason }) =>
      Effect.gen(function* () {
        const draft = new TransactionBuilder(new Account(source, "1"), {
          fee: BASE_FEE,
          networkPassphrase: Networks.TESTNET,
          timebounds: { minTime, maxTime: Number(NOW + 30n) },
        })
          .addOperation(Operation.restoreFootprint({}))
          .setSorobanData(sorobanData ?? new SorobanDataBuilder().build());

        const refusal = yield* Effect.flip(send(draft.build().toXdr()));

        assert.deepInclude(refusal, { reason });
        assert.deepStrictEqual(chain.sent, []);
      }).pipe(Effect.provide(submission)),
  );

  it.effect("claims no expiry without a retention window", () =>
    Effect.gen(function* () {
      const { transaction } = yield* assemble(trade("buy"));
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = 0n;

      const failure = yield* Effect.flip(reconcile(transaction));

      assert.strictEqual(failure._tag, "LedgerUnavailable");
    }).pipe(Effect.provide(submission)),
  );
});
