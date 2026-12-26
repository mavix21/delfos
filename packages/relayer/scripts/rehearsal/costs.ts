import { FEE_CEILINGS } from "@delfos/account/sponsored-operation";
import { Effect, Schema } from "effect";

import { DAILY_FEE_CEILING } from "../../src/journal.ts";
import { sharedCapacity } from "../../src/shared-capacity.ts";
import { USDC } from "../restock.ts";
import { horizon } from "../testnet-accounts.ts";
import { TEN_TRADES_CEILING } from "./capacity.ts";
import type { Customer } from "./customer.ts";
import { ask } from "./direct.ts";
import { chargedTransactions } from "./journal.ts";
import { leftOpen, measured, passed, requireThat, xlm } from "./report.ts";
import type { Stage } from "./stage.ts";

const FIRST_CUSTOMER_CEILING = 9_000_000n;

const TRADES_COMPARED = 10;

const CEILINGS = {
  creation: FEE_CEILINGS.AccountCreation,
  credit: FEE_CEILINGS.TreasuryPayment,
  buy: FEE_CEILINGS.Trade,
  sell: FEE_CEILINGS.Trade,
  restore: FEE_CEILINGS.Restore,
};

const Amount = Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0));

const Purchase = Schema.Struct({ source_amount: Amount, amount: Amount });

const Balances = Schema.Struct({
  balances: Schema.Array(
    Schema.Struct({
      asset_code: Schema.optional(Schema.String),
      balance: Amount,
    }),
  ),
});

type Charged = Effect.Success<ReturnType<typeof chargedTransactions>>[number];

export const reportCosts = Effect.fn("reportCosts")(function* (
  stage: Stage,
  customer: Customer,
) {
  const transactions = yield* chargedTransactions(stage);

  for (const { hash, kind, successful, charged } of transactions) {
    yield* requireThat(
      `the ${kind} ceiling`,
      charged <= CEILINGS[kind],
      `${charged} stroops`,
    );
    yield* passed("the ledger charge matches the journal", {
      kind,
      successful,
      chargedXlm: xlm(charged),
      ceilingXlm: xlm(CEILINGS[kind]),
      hash,
    });
  }

  yield* compareCustomer(
    transactions.filter(({ account }) => account === customer.account),
  );
  yield* reportInventory(stage);
  yield* reportReserves(stage);

  yield* measured("the shared capacity after the rehearsal", {
    ...(yield* sharedCapacity.pipe(Effect.provide(stage.shared))),
    dailyBudgetXlm: xlm(DAILY_FEE_CEILING),
  });
  yield* leftOpen(
    "shared setup and maintenance per active customer",
    "it needs a real count of active customers",
  );
  yield* leftOpen(
    "Worker, RPC and database usage",
    "it needs the hosted Worker's own metrics",
  );
});

const compareCustomer = Effect.fn("compareCustomer")(function* (
  transactions: ReadonlyArray<Charged>,
) {
  const settled = transactions.filter(({ successful }) => successful);

  const setup = settled.filter(
    ({ kind }) => kind === "creation" || kind === "credit",
  );

  const trades = settled
    .filter(({ kind }) => kind === "buy" || kind === "sell")
    .slice(0, TRADES_COMPARED);

  const [first] = trades;

  if (!first || trades.length < TRADES_COMPARED) {
    return yield* leftOpen(
      "first-customer and repeat costs against the ceilings",
      `setup charged ${xlm(total(setup))} test XLM and no round was open to trade in`,
    );
  }

  const firstCustomer = total([...setup, first]);
  const tenTrades = total([...setup, ...trades]);

  yield* requireThat(
    "the first-customer ceilings",
    firstCustomer <= FIRST_CUSTOMER_CEILING && tenTrades <= TEN_TRADES_CEILING,
    `${firstCustomer} and ${tenTrades} stroops`,
  );

  yield* passed("first-customer and repeat costs fit their ceilings", {
    firstCustomerXlm: xlm(firstCustomer),
    firstCustomerCeilingXlm: xlm(FIRST_CUSTOMER_CEILING),
    tenTradesXlm: xlm(tenTrades),
    tenTradesCeilingXlm: xlm(TEN_TRADES_CEILING),
  });
});

const reportInventory = Effect.fn("reportInventory")(function* ({
  treasury,
}: Stage) {
  const check = "the exchange price of test money, apart from fees";

  const { records } = yield* ask("the treasury's purchase", () =>
    horizon.payments().forAccount(treasury.publicKey()).limit(200).call(),
  );

  const purchases = yield* Schema.decodeUnknownEffect(Schema.Array(Purchase))(
    records.filter(
      (record) =>
        record.type === "path_payment_strict_receive" &&
        record.from === treasury.publicKey() &&
        record.to === treasury.publicKey() &&
        record.source_asset_type === "native" &&
        record.asset_code === USDC.getCode() &&
        record.asset_issuer === USDC.getIssuer(),
    ),
  );

  if (purchases.length === 0) {
    return yield* leftOpen(check, "Horizon shows no purchase yet");
  }

  yield* measured(check, {
    purchases: purchases.map(({ source_amount, amount }) => ({
      testXlm: source_amount,
      testUsdc: amount,
    })),
  });
});

const reportReserves = Effect.fn("reportReserves")(function* ({
  release,
  treasury,
}: Stage) {
  const [sponsorHolds, treasuryHolds] = yield* Effect.forEach(
    [release.sponsor, treasury.publicKey()],
    (payer) =>
      ask("the reserves", () => horizon.loadAccount(payer)).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Balances)),
        Effect.map(({ balances }) =>
          Object.fromEntries(
            balances.map(({ asset_code = "XLM", balance }) => [
              asset_code,
              balance,
            ]),
          ),
        ),
      ),
  );

  yield* measured("what the sponsor and the treasury still hold", {
    sponsor: sponsorHolds ?? {},
    treasury: treasuryHolds ?? {},
  });
});

const total = (transactions: ReadonlyArray<Charged>) =>
  transactions.reduce((sum, { charged }) => sum + charged, 0n);
