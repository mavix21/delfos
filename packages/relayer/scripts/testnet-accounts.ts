import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  NotFoundError,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schedule } from "effect";

import { SetupFailed } from "./setup-failed.ts";

const USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);

const ONE_CREDIT = 10;

const STOCK = "100";

const STOCK_COST_LIMIT = "60";

const REQUEST_TIMEOUT = "20 seconds";

const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

export const ensureAccount = Effect.fn("ensureAccount")(function* (
  address: string,
) {
  if (Option.isSome(yield* load(address))) return false;

  yield* requestFunding(address).pipe(
    Effect.retry({ schedule: Schedule.spaced("5 seconds"), times: 2 }),
  );

  return true;
});

export const ensureTestDollars = Effect.fn("ensureTestDollars")(function* (
  treasury: Keypair,
) {
  const account = yield* load(treasury.publicKey()).pipe(
    Effect.flatMap(Effect.fromOption),
    Effect.mapError(() => unavailable),
  );

  const line = account.balances.find(
    (balance) =>
      "asset_issuer" in balance &&
      balance.asset_code === USDC.getCode() &&
      balance.asset_issuer === USDC.getIssuer(),
  );

  if (line && Number(line.balance) >= ONE_CREDIT) return false;

  const purchase = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: STOCK_COST_LIMIT,
        destination: treasury.publicKey(),
        destAsset: USDC,
        destAmount: STOCK,
        path: [],
      }),
    )
    .setTimeout(60)
    .build();

  purchase.sign(treasury);

  yield* Effect.tryPromise({
    try: () => horizon.submitTransaction(purchase),
    catch: () => unavailable,
  });

  return true;
});

const unavailable = new SetupFailed({
  problem: `testnet did not sell ${STOCK} test USDC for at most ${STOCK_COST_LIMIT} test XLM.`,
});

const load = (address: string) =>
  Effect.tryPromise({
    try: () =>
      horizon
        .loadAccount(address)
        .then(Option.some, (cause) =>
          cause instanceof NotFoundError
            ? Option.none()
            : Promise.reject(cause),
        ),
    catch: () =>
      new SetupFailed({
        problem: `Horizon did not answer for ${address}. Run setup again.`,
      }),
  });

const requestFunding = Effect.fn("requestFunding")(function* (address: string) {
  const failed = new SetupFailed({
    problem: `Friendbot did not fund ${address}. Run setup again.`,
  });

  yield* Effect.tryPromise({
    try: (signal) =>
      fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal }),
    catch: () => failed,
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () => Effect.fail(failed),
    }),
  );

  if (Option.isNone(yield* load(address))) return yield* failed;
});
