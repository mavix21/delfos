import { assert, describe, it } from "@effect/vitest";
import {
  Account,
  Address,
  BASE_FEE,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option } from "effect";
import { afterEach, beforeEach, vi } from "vitest";

import { fakeFetch, type Landed } from "./fake-rpc.ts";
import { Ledger } from "./ledger.ts";
import {
  assemble,
  derived,
  read,
  send,
  submission,
  submissionWorld,
  withdrawalSigned,
} from "./test/submissions.ts";
import { i128, otherContract, payment, release } from "./test/trades.ts";
import { landedDeposit } from "./withdrawal.ts";

const CASHIER_WITH_MEMO =
  "MBN4NNCDGJO4XW4KQU3CBIESUJWFVBUZPOKUZHT7W7WRB7CWOA7BWAAAAGNWP2WOHOFTQ";

const withdrawal = { memo: 1_766_975_000_123n, amount: 30_000_000n };

let chain = submissionWorld();

beforeEach(() => {
  chain = submissionWorld();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const alterations = [
  { name: "a larger amount", altered: { amount: "30000001" } },
  { name: "another memo", altered: { memo: "1766975000124" } },
];

describe("withdrawing to the anchor", () => {
  it.effect("sends exactly what the owner signed", () =>
    Effect.gen(function* () {
      const { transaction } = yield* assemble(
        yield* withdrawalSigned(withdrawal),
      );

      const { operation } = read(transaction);
      assert(operation.type === "invokeHostFunction");
      const [entry] = operation.auth ?? [];

      assert.strictEqual(
        entry?.rootInvocation.toXdr("base64"),
        payment(
          Address.fromString(derived.account).toScVal(),
          CASHIER_WITH_MEMO,
          i128("30000000"),
        ).toXdr("base64"),
      );
    }).pipe(Effect.provide(submission)),
  );

  it.effect.each(alterations)("refuses $name", ({ altered }) =>
    Effect.gen(function* () {
      const request = yield* withdrawalSigned(withdrawal);

      const refusal = yield* Effect.flip(
        assemble({
          ...request,
          withdrawal: { ...request.withdrawal, ...altered },
        }),
      );

      assert.deepInclude(refusal, { reason: "authorization" });
    }).pipe(Effect.provide(submission)),
  );
});

describe("paying for a withdrawal", () => {
  it.effect("never sends one whose fee passes its own ceiling", () =>
    Effect.gen(function* () {
      const { transaction } = yield* assemble(
        yield* withdrawalSigned(withdrawal),
      );

      const costly = TransactionBuilder.cloneFrom(
        read(transaction).transaction,
        { fee: BASE_FEE, networkPassphrase: Networks.TESTNET },
      )
        .setSorobanData(
          new SorobanDataBuilder(read(transaction).data)
            .setResourceFee(1_500_000)
            .build(),
        )
        .build();

      const refusal = yield* Effect.flip(send(costly.toXdr()));

      assert.deepInclude(refusal, { reason: "fee" });
    }).pipe(Effect.provide(submission)),
  );
});

const deposits: ReadonlyArray<{
  readonly name: string;
  readonly payee: string;
  readonly status: Landed["status"];
  readonly amount: Option.Option<bigint>;
}> = [
  {
    name: "counts a payment to the account",
    payee: derived.account,
    status: "SUCCESS",
    amount: Option.some(27_000_000n),
  },
  {
    name: "ignores a payment to someone else",
    payee: otherContract,
    status: "SUCCESS",
    amount: Option.none(),
  },
  {
    name: "ignores a payment that failed",
    payee: derived.account,
    status: "FAILED",
    amount: Option.none(),
  },
];

describe("reading a deposit from the ledger", () => {
  it.effect.each(deposits)("$name", ({ payee, status, amount }) =>
    Effect.gen(function* () {
      const paid = payment(
        Address.fromString(release.sponsor).toScVal(),
        payee,
        i128("27000000"),
      );

      assert(paid.function.type === "sorobanAuthorizedFunctionTypeContractFn");

      const transaction = new TransactionBuilder(
        new Account(release.sponsor, "1"),
        { fee: BASE_FEE, networkPassphrase: Networks.TESTNET },
      )
        .addOperation(
          Operation.invokeHostFunction({
            func: xdr.HostFunction.hostFunctionTypeInvokeContract(
              paid.function.contractFn,
            ),
            auth: [],
          }),
        )
        .setTimeout(0)
        .build();

      chain.landed.set("deposit", { status, envelope: transaction.toXdr() });

      assert.deepStrictEqual(
        yield* landedDeposit("deposit", derived.account),
        amount,
      );
    }).pipe(Effect.provide(Ledger.testnet)),
  );
});
