import {
  Account,
  Address,
  MuxedAccount,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { Ledger } from "./ledger.ts";
import { i128, invocation } from "./owner-call.ts";
import { invocationIn, Units, USDC_SAC } from "./trade.ts";

export const ANCHOR_CASHIER =
  "GBN4NNCDGJO4XW4KQU3CBIESUJWFVBUZPOKUZHT7W7WRB7CWOA7BXVQF";

export const WITHDRAWAL_LEDGERS = 60;

export const WITHDRAWAL_RULES = [0];

export const Withdrawal = Schema.Struct({
  memo: Schema.BigIntFromString.check(
    Schema.isBetweenBigInt({ minimum: 0n, maximum: (1n << 64n) - 1n }),
  ),
  amount: Units,
});

export type Withdrawal = typeof Withdrawal.Type;

export function withdrawalArgs(
  owner: string,
  { memo, amount }: Withdrawal,
): Array<xdr.ScVal> {
  const payee = new MuxedAccount(
    new Account(ANCHOR_CASHIER, "0"),
    String(memo),
  );

  return [
    Address.fromString(owner).toScVal(),
    Address.fromString(payee.accountId()).toScVal(),
    i128(amount),
  ];
}

export const withdrawalAuthorization = (
  owner: string,
  withdrawal: Withdrawal,
) => invocation(USDC_SAC, "transfer", withdrawalArgs(owner, withdrawal));

const landedPayment = Effect.fn("landedPayment")(function* (hash: string) {
  const ledger = yield* Ledger;
  const { found } = yield* ledger.rpcTransaction(hash);

  const transaction = Option.isSome(found)
    ? found
    : yield* ledger.historyTransaction(hash);

  return Option.gen(function* () {
    const { envelope, successful, ledger: sequence } = yield* transaction;
    const { call, auth } = yield* invocationIn(envelope);

    if (
      Address.fromScAddress(call.contractAddress).toString() !== USDC_SAC ||
      String(call.functionName) !== "transfer"
    ) {
      return yield* Option.none();
    }

    return { args: call.args, auth, successful, ledger: sequence };
  });
});

export const landedWithdrawal = Effect.fn("landedWithdrawal")(function* (
  hash: string,
  authorization: string,
) {
  return Option.filter(yield* landedPayment(hash), ({ auth }) => {
    const [entry, ...others] = auth;

    return others.length === 0 && entry?.toXdr("base64") === authorization;
  });
});

const Received = Schema.Tuple([
  Schema.String,
  Schema.String,
  Schema.BigInt.check(Schema.isGreaterThanBigInt(0n)),
]);

export const landedDeposit = Effect.fn("landedDeposit")(function* (
  hash: string,
  account: string,
) {
  return Option.flatMap(yield* landedPayment(hash), ({ args, successful }) =>
    Schema.decodeUnknownOption(Received)(
      args.map((arg) => scValToNative(arg)),
    ).pipe(
      Option.filter(([, payee]) => successful && payee === account),
      Option.map(([, , amount]) => amount),
    ),
  );
});
