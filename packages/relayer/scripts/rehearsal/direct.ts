import { RPC_URL } from "@delfos/account/ledger";
import {
  type Keypair,
  Networks,
  rpc,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";

import { RehearsalFailed } from "./report.ts";

const INCLUSION_FEE = "10000";

const FeeCharged = Schema.BigInt.check(Schema.isGreaterThanBigInt(0n));

const testnet = new rpc.Server(RPC_URL);

export const ask = <A>(
  request: string,
  run: (server: rpc.Server) => Promise<A>,
) =>
  Effect.tryPromise({
    try: () => run(testnet),
    catch: (cause) =>
      new RehearsalFailed({ check: request, found: String(cause) }),
  });

export const compose = Effect.fn("compose")(function* (
  payer: string,
  operation: xdr.Operation,
  footprint?: xdr.SorobanTransactionData,
) {
  const account = yield* ask("the payer", (server) => server.getAccount(payer));

  const builder = new TransactionBuilder(account, {
    fee: INCLUSION_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(30);

  if (footprint) builder.setSorobanData(footprint);

  return builder.build();
});

export const submitAs = Effect.fn("submitAs")(function* (
  payer: Keypair,
  operation: xdr.Operation,
  footprint?: xdr.SorobanTransactionData,
) {
  const unprepared = yield* compose(payer.publicKey(), operation, footprint);

  const transaction = yield* ask("the simulation", (server) =>
    server.prepareTransaction(unprepared),
  );

  transaction.sign(payer);

  const hash = xdr.encodeBytes(transaction.hash(), "hex");

  yield* ask("the submission", (server) => server.sendTransaction(transaction));

  const landed = yield* ask("the confirmation", (server) =>
    server.pollTransaction(hash, { attempts: 30 }),
  );

  if (landed.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    return yield* new RehearsalFailed({ check: hash, found: landed.status });
  }

  const charged = yield* Schema.decodeUnknownEffect(FeeCharged)(
    landed.resultXdr.feeCharged,
  );

  return { hash, charged };
});
