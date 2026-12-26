import { FEE_CEILINGS } from "@delfos/account/sponsored-operation";
import { Effect } from "effect";

import { DAILY_FEE_CEILING } from "../../src/journal.ts";
import { sharedCapacity } from "../../src/shared-capacity.ts";
import { horizon } from "../testnet-accounts.ts";
import type { Customer } from "./customer.ts";
import { ask } from "./direct.ts";
import { chargedTransactions } from "./journal.ts";
import { leftOpen, passed, requireThat, xlm } from "./report.ts";
import type { Stage } from "./stage.ts";

const FIRST_CUSTOMER_CEILING = 9_000_000n;

const TEN_TRADES_CEILING = 36_000_000n;

const TRADES_COMPARED = 10;

const CEILINGS = {
  creation: FEE_CEILINGS.AccountCreation,
  credit: FEE_CEILINGS.TreasuryPayment,
  buy: FEE_CEILINGS.Trade,
  sell: FEE_CEILINGS.Trade,
};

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

  yield* passed("sponsor headroom after the rehearsal", {
    ...(yield* sharedCapacity.pipe(Effect.provide(stage.shared))),
    dailyBudgetXlm: xlm(DAILY_FEE_CEILING),
  });
});

const compareCustomer = Effect.fn("compareCustomer")(function* (
  transactions: ReadonlyArray<Charged>,
) {
  const setup = transactions.filter(
    ({ kind }) => kind === "creation" || kind === "credit",
  );

  const trades = transactions
    .filter(
      ({ kind, successful }) =>
        successful && (kind === "buy" || kind === "sell"),
    )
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
  const { records } = yield* ask("the treasury's purchase", () =>
    horizon.payments().forAccount(treasury.publicKey()).limit(200).call(),
  );

  const purchases = records.flatMap((record) =>
    record.type === "path_payment_strict_receive"
      ? [{ testXlm: record.source_amount, testUsdc: record.amount }]
      : [],
  );

  yield* passed("the exchange price of test money, apart from fees", {
    purchases,
  });
});

const total = (transactions: ReadonlyArray<Charged>) =>
  transactions.reduce((sum, { charged }) => sum + charged, 0n);
