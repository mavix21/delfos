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

export const LOT = 100;

export const COST_LIMITS = {
  treasury: { lot: 60, day: 600 },
  house: { lot: 80, day: 800 },
};

export const PURCHASE_SECONDS = 60;

export interface Buyer<E = never> {
  readonly name: keyof typeof COST_LIMITS;
  readonly address: string;
  sign(envelope: string): Effect.Effect<string, E>;
}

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

const refusals = (buyer: Buyer["name"]) => ({
  path: `nobody on testnet sells ${LOT} test USDC right now`,
  price: `${LOT} test USDC costs more than ${COST_LIMITS[buyer].lot} test XLM`,
  day: `another purchase could pass ${COST_LIMITS[buyer].day} test XLM today`,
  reserve: `the ${buyer} must keep ${KEPT_LUMENS} test XLM for its own fees`,
});

export class RestockRefused extends Schema.TaggedError<RestockRefused>()(
  "RestockRefused",
  {
    buyer: Schema.Literals(["treasury", "house"]),
    reason: Schema.Literals(["path", "price", "day", "reserve"]),
  },
) {
  override get message() {
    return `the ${this.buyer} bought nothing: ${refusals(this.buyer)[this.reason]}.`;
  }
}

export const ensureTestDollars = Effect.fn("ensureTestDollars")(function* (
  treasury: Keypair,
) {
  const { dollars } = yield* holdings("treasury", treasury.publicKey());

  if (dollars >= ONE_CREDIT) return false;

  yield* restock(treasury);

  return true;
});

export const holdings = Effect.fn("holdings")(function* (
  name: Buyer["name"],
  address: string,
) {
  const account = yield* openAccount(name, address);

  return {
    dollars: yield* holding(account, USDC),
    lumens: yield* holding(account, Asset.native()),
  };
});

export const restock = (treasury: Keypair) =>
  buyLot({
    name: "treasury",
    address: treasury.publicKey(),
    sign: (envelope) =>
      Effect.sync(() => {
        const purchase = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);

        purchase.sign(treasury);

        return purchase.toXdr();
      }),
  });

export const buyLot = Effect.fn("buyLot")(function* <E>(buyer: Buyer<E>) {
  const { name, address } = buyer;
  const limits = COST_LIMITS[name];
  const account = yield* openAccount(name, address);
  const lumens = yield* holding(account, Asset.native());

  if (lumens - limits.lot < KEPT_LUMENS) {
    return yield* new RestockRefused({ buyer: name, reason: "reserve" });
  }

  const spent = yield* spentToday(name, address);

  if (spent + limits.lot > limits.day) {
    return yield* new RestockRefused({ buyer: name, reason: "day" });
  }

  const purchase = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: String(limits.lot),
        destination: address,
        destAsset: USDC,
        destAmount: String(LOT),
        path: yield* fairPath(name),
      }),
    )
    .setTimeout(PURCHASE_SECONDS)
    .build();

  const envelope = yield* buyer.sign(purchase.toXdr());

  const signed = yield* Effect.try({
    try: () => TransactionBuilder.fromXdr(envelope, Networks.TESTNET),
    catch: () => wrongSignature(name),
  });

  if (Buffer.compare(signed.hash(), purchase.hash()) !== 0)
    return yield* wrongSignature(name);

  const { hash } = yield* ask("the purchase", () =>
    horizon.submitTransaction(signed),
  );

  return hash;
});

const wrongSignature = (name: Buyer["name"]) =>
  new SetupFailed({
    problem: `the ${name} key did not sign the purchase it was given, so nothing was sent.`,
  });

const fairPath = Effect.fn("fairPath")(function* (buyer: Buyer["name"]) {
  const { records } = yield* ask("the price of test USDC", () =>
    horizon.strictReceivePaths([Asset.native()], USDC, String(LOT)).call(),
  );

  const offers = yield* Schema.decodeUnknownEffect(Schema.Array(Offer))(
    records,
  ).pipe(Effect.mapError(() => unanswered("the price of test USDC")));

  const [best] = offers.toSorted(
    (one, other) => one.source_amount - other.source_amount,
  );

  if (!best) return yield* new RestockRefused({ buyer, reason: "path" });

  if (best.source_amount > COST_LIMITS[buyer].lot) {
    return yield* new RestockRefused({ buyer, reason: "price" });
  }

  return best.path.map((hop) =>
    "asset_code" in hop
      ? new Asset(hop.asset_code, hop.asset_issuer)
      : Asset.native(),
  );
});

const spentToday = Effect.fn("spentToday")(function* (
  name: Buyer["name"],
  address: string,
) {
  const now = yield* Clock.currentTimeMillis;
  const day = new Date(now).toISOString().slice(0, 10);
  let spent = 0;

  let page = yield* ask(`the ${name}'s payments`, () =>
    horizon.payments().forAccount(address).order("desc").limit(200).call(),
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
        payment.from === address
      ) {
        spent += yield* readAmount(payment.source_amount);
      }
    }

    if (today.length < records.length) break;

    page = yield* ask(`the ${name}'s payments`, () => next());
  }

  return spent;
});

const openAccount = Effect.fn("openAccount")(function* (
  name: Buyer["name"],
  address: string,
) {
  const account = yield* loadAccount(address);

  if (Option.isSome(account)) return account.value;

  return yield* new SetupFailed({
    problem: `the ${name} ${address} is not open on testnet. Fund it first.`,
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
    Effect.mapError(() => unanswered("the amounts")),
  );

const unanswered = (request: string) =>
  new SetupFailed({
    problem: `testnet did not confirm ${request}. Try again in a minute.`,
  });

const ask = <A>(request: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => unanswered(request) });
