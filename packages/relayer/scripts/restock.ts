import {
  Asset,
  type Horizon,
  type Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { Clock, Effect, Option, Schema } from "effect";

import { SetupFailed } from "./setup-failed.ts";
import { horizon, loadAccount } from "./testnet-accounts.ts";

export const USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);

const ONE_CREDIT = 10;

const LOT = "100";

const LOT_COST_LIMIT = 60;

const DAILY_COST_LIMIT = 600;

const KEPT_LUMENS = 100;

const Amount = Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0));

const Hop = Schema.Union([
  Schema.Struct({ asset_type: Schema.Literal("native") }),
  Schema.Struct({ asset_code: Schema.String, asset_issuer: Schema.String }),
]);

const Offer = Schema.Struct({
  source_amount: Amount,
  path: Schema.Array(Hop),
});

const REFUSALS = {
  path: `nobody on testnet sells ${LOT} test USDC right now`,
  price: `${LOT} test USDC costs more than ${LOT_COST_LIMIT} test XLM`,
  day: `another purchase could pass ${DAILY_COST_LIMIT} test XLM today`,
  reserve: `the treasury must keep ${KEPT_LUMENS} test XLM for its own fees`,
};

export class RestockRefused extends Schema.TaggedError<RestockRefused>()(
  "RestockRefused",
  { reason: Schema.Literals(["path", "price", "day", "reserve"]) },
) {
  override get message() {
    return `the treasury bought nothing: ${REFUSALS[this.reason]}.`;
  }
}

export const ensureTestDollars = Effect.fn("ensureTestDollars")(function* (
  treasury: Keypair,
) {
  const account = yield* openAccount(treasury);

  if ((yield* holding(account, USDC)) >= ONE_CREDIT) return false;

  yield* restock(treasury);

  return true;
});

export const restock = Effect.fn("restock")(function* (treasury: Keypair) {
  const account = yield* openAccount(treasury);

  const lumens = yield* holding(account, Asset.native());

  if (lumens - LOT_COST_LIMIT < KEPT_LUMENS) {
    return yield* new RestockRefused({ reason: "reserve" });
  }

  const spent = yield* spentToday(treasury.publicKey());

  if (spent + LOT_COST_LIMIT > DAILY_COST_LIMIT) {
    return yield* new RestockRefused({ reason: "day" });
  }

  const purchase = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: String(LOT_COST_LIMIT),
        destination: treasury.publicKey(),
        destAsset: USDC,
        destAmount: LOT,
        path: yield* fairPath,
      }),
    )
    .setTimeout(60)
    .build();

  purchase.sign(treasury);

  yield* ask("the purchase", () => horizon.submitTransaction(purchase));
});

const fairPath = Effect.gen(function* () {
  const { records } = yield* ask("the price of test USDC", () =>
    horizon.strictReceivePaths([Asset.native()], USDC, LOT).call(),
  );

  const offers = yield* Schema.decodeUnknownEffect(Schema.Array(Offer))(
    records,
  ).pipe(Effect.mapError(() => unanswered("the price of test USDC")));

  const [best] = offers.toSorted(
    (one, other) => one.source_amount - other.source_amount,
  );

  if (!best) return yield* new RestockRefused({ reason: "path" });

  if (best.source_amount > LOT_COST_LIMIT) {
    return yield* new RestockRefused({ reason: "price" });
  }

  return best.path.map((hop) =>
    "asset_code" in hop
      ? new Asset(hop.asset_code, hop.asset_issuer)
      : Asset.native(),
  );
});

const spentToday = Effect.fn("spentToday")(function* (treasury: string) {
  const now = yield* Clock.currentTimeMillis;
  const day = new Date(now).toISOString().slice(0, 10);
  let spent = 0;

  let page = yield* ask("the treasury's payments", () =>
    horizon.payments().forAccount(treasury).order("desc").limit(200).call(),
  );

  while (page.records.length > 0) {
    const { records, next } = page;

    const today = records.filter(({ created_at }) =>
      created_at.startsWith(day),
    );

    for (const payment of today) {
      if (
        payment.type === "path_payment_strict_receive" &&
        payment.source_asset_type === "native" &&
        payment.from === treasury
      ) {
        spent += yield* readAmount(payment.source_amount);
      }
    }

    if (today.length < records.length) break;

    page = yield* ask("the treasury's payments", () => next());
  }

  return spent;
});

const openAccount = Effect.fn("openAccount")(function* (treasury: Keypair) {
  const account = yield* loadAccount(treasury.publicKey());

  if (Option.isSome(account)) return account.value;

  return yield* new SetupFailed({
    problem: `the treasury ${treasury.publicKey()} is not open on testnet. Run setup first.`,
  });
});

function holding({ balances }: Horizon.AccountResponse, asset: Asset) {
  const line = balances.find((balance) =>
    "asset_issuer" in balance
      ? balance.asset_code === asset.getCode() &&
        balance.asset_issuer === asset.getIssuer()
      : balance.asset_type === "native" && asset.isNative(),
  );

  return line ? readAmount(line.balance) : Effect.succeed(0);
}

const readAmount = (amount: string) =>
  Schema.decodeEffect(Amount)(amount).pipe(
    Effect.mapError(() => unanswered("the treasury's amounts")),
  );

const unanswered = (request: string) =>
  new SetupFailed({
    problem: `testnet did not confirm ${request}. Try again in a minute.`,
  });

const ask = <A>(request: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => unanswered(request) });
