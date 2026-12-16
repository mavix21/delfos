import { assert, describe, it } from "@effect/vitest";
import { xdr } from "@stellar/stellar-sdk";
import { Effect } from "effect";
import { afterEach, beforeEach, vi } from "vitest";

import { fakeFetch, type Landed } from "./fake-rpc.ts";
import { SubmissionStatus } from "./submission.ts";
import {
  assemble,
  read,
  reconcile,
  send,
  submission,
  submissionWorld,
  trade,
} from "./test/submissions.ts";
import { NOW } from "./test/trades.ts";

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

const land = (
  records: Map<string, Landed>,
  envelope: string,
  status: Landed["status"] = "SUCCESS",
) => {
  records.set(hashOf(envelope), { status, envelope });
};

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
    expected: (hash) => SubmissionStatus.Succeeded({ hash, ledger: 900 }),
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
    expected: (hash) => SubmissionStatus.Succeeded({ hash, ledger: 900 }),
  },
];

const resolutions: ReadonlyArray<{
  readonly name: string;
  readonly arrange: (envelope: string) => void;
  readonly expected: SubmissionStatus["_tag"];
}> = [
  {
    name: "the ledger applied it",
    arrange: (envelope) => land(chain.landed, envelope),
    expected: "Succeeded",
  },
  {
    name: "the ledger failed it",
    arrange: (envelope) => land(chain.landed, envelope, "FAILED"),
    expected: "Failed",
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
    name: "only the network history still has it",
    arrange: (envelope) => {
      chain.closeTime = NOW + 30n;
      chain.oldestCloseTime = NOW + 1n;
      land(chain.history, envelope);
    },
    expected: "Succeeded",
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

  it.effect.each(resolutions)(
    "reconciles a send by its hash when $name",
    ({ arrange, expected }) =>
      Effect.gen(function* () {
        const { transaction } = yield* assemble(trade("buy"));

        arrange(transaction);

        const outcome = yield* reconcile(transaction);

        assert.strictEqual(outcome._tag, expected);
        assert.strictEqual(outcome.hash, hashOf(transaction));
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

  it.effect("never sends an envelope from another payer", () =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(send(chain.creation.envelope));

      assert.deepInclude(refusal, { reason: "envelope" });
      assert.deepStrictEqual(chain.sent, []);
    }).pipe(Effect.provide(submission)),
  );
});
