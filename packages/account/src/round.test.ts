import { assert, it } from "@effect/vitest";
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Effect, Option } from "effect";
import { afterEach, beforeEach, vi } from "vitest";
import { LedgerUnavailable, TradeRejected } from "./errors.ts";
import { fakeFetch } from "./fake-rpc.ts";
import { Ledger } from "./ledger.ts";
import { ContractId } from "./release.ts";
import { currentRound, holdings, lastTradedRound } from "./round.ts";
import {
  browserTrader,
  i128,
  market,
  NOW,
  otherContract,
  quotedTrade,
  struct,
  testTrader,
  u64,
} from "./test/trades.ts";
import { landedTrade, tradeAuthorization, TradeIntent } from "./trade.ts";

const owner = {
  credentialId: Uint8Array.of(1),
  publicKey: new Uint8Array(65).fill(4),
};

const { authorized, world, evidence } = testTrader(owner);

const fixing = (timestamp: bigint) =>
  struct([
    [
      "primary",
      struct([
        ["price", i128("9876100000000000000")],
        ["timestamp", u64(timestamp)],
      ]),
    ],
  ]);

let chain = world();

beforeEach(() => {
  chain = world();
  chain.closeTime = NOW + 299n;
  chain.views.set("market_at", Address.fromString(market).toScVal());
  chain.views.set("fixing", fixing(NOW));
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => vi.unstubAllGlobals());

const round = currentRound.pipe(Effect.provide(Ledger.testnet));

it.effect(
  "keeps the opening price for the current five-minute interval until cutoff",
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* round, {
        market: ContractId.make(market),
        end: 1800000300n,
        opening: 9876100000000000000n,
      });
    }),
);

it.effect("distinguishes an unlisted interval from a failed lookup", () =>
  Effect.gen(function* () {
    chain.views.set("market_at", xdr.ScVal.scvVoid());
    assert.isNull((yield* round).market);
    chain.views.delete("market_at");
    assert.instanceOf(yield* Effect.flip(round), LedgerUnavailable);
  }),
);

it.effect.each([
  {
    name: "cutoff",
    view: "config",
    value: struct([["cutoff", u64(NOW + 600n)]]),
  },
  { name: "opening price", view: "fixing", value: fixing(NOW - 300n) },
])("rejects another interval's $name", ({ view, value }) =>
  Effect.gen(function* () {
    chain.views.set(view, value);
    const failure = yield* Effect.flip(round);
    assert.instanceOf(failure, TradeRejected);
    assert.equal(failure.reason, "market");
  }),
);

it.effect(
  "refuses a negative holding instead of treating it as available",
  () =>
    Effect.gen(function* () {
      chain.views.set("balance", i128("10000000"));
      chain.views.set(
        "position",
        struct([
          ["no", i128("-1")],
          ["yes", i128("123")],
        ]),
      );

      const failure = yield* Effect.flip(
        holdings(ContractId.make(market), evidence.account, null),
      );

      assert.instanceOf(failure, TradeRejected);
      assert.equal(failure.reason, "market");
    }).pipe(Effect.provide(Ledger.testnet)),
);

it.effect.each([
  {
    name: "a buy from Cash",
    action: "buy" as const,
    left: { cash: 7_000_000n, Yes: 5_000_000n, No: 1_000_000n },
  },
  {
    name: "a cash-out from its position",
    action: "sell" as const,
    left: { cash: 10_000_000n, Yes: 2_000_000n, No: 1_000_000n },
  },
])("takes $name while it is unsettled", ({ action, left }) =>
  Effect.gen(function* () {
    chain.views.set("balance", i128("10000000"));
    chain.views.set(
      "position",
      struct([
        ["no", i128("1000000")],
        ["yes", i128("5000000")],
      ]),
    );

    const unsettled = TradeIntent.make({
      market: ContractId.make(market),
      action,
      outcome: "Yes",
      amount: 3_000_000n,
      minOut: 1n,
      expiresAt: NOW,
    });

    assert.deepStrictEqual(
      yield* holdings(unsettled.market, evidence.account, unsettled),
      left,
    );
  }).pipe(Effect.provide(Ledger.testnet)),
);

const symbol = (name: string) => nativeToScVal(name, { type: "symbol" });

const finalAs = (result: string) =>
  xdr.ScVal.scvVec([symbol("Final"), xdr.ScVal.scvVec([symbol(result)])]);

const open = xdr.ScVal.scvVec([symbol("Open")]);

const ownerEvent = (
  name: string,
  contract: string,
  ledger: number,
  value: xdr.ScVal,
) => ({
  contract,
  ledger,
  topics: [symbol(name), Address.fromString(evidence.account).toScVal()],
  value,
});

const none = xdr.ScVal.scvVoid();

it.effect.each([
  {
    name: "waits for the result",
    finality: open,
    held: ["98", "3"],
    ended: { result: null, payout: 0n, isPaid: false },
  },
  {
    name: "owes the winning shares",
    finality: finalAs("Yes"),
    held: ["98", "3"],
    ended: { result: "Yes", payout: 98n, isPaid: false },
  },
  {
    name: "paid the winner",
    finality: finalAs("Yes"),
    held: ["0", "0"],
    payouts: [
      ownerEvent("redeemed", market, 36_000, struct([["paid", i128("98")]])),
    ],
    ended: { result: "Yes", payout: 98n, isPaid: true },
  },
  {
    name: "was lost",
    finality: finalAs("No"),
    held: ["98", "0"],
    ended: { result: "No", payout: 0n, isPaid: false },
  },
  {
    name: "was void",
    finality: finalAs("Void"),
    held: ["98", "3"],
    ended: { result: "Void", payout: 50n, isPaid: false },
  },
  {
    name: "was cashed out before the end",
    finality: finalAs("Yes"),
    held: ["0", "0"],
    ended: null,
  },
])(
  "finds the last round of an account that $name",
  ({ finality, held: [yes = "", no = ""], payouts = [], ended }) =>
    Effect.gen(function* () {
      chain.sequence = 50_000;
      chain.views.set(`${market}.state`, struct([["finality", finality]]));
      chain.views.set(
        `${market}.position`,
        struct([
          ["no", i128(no)],
          ["yes", i128(yes)],
        ]),
      );
      chain.events.push(
        ownerEvent("bought", market, 25_000, none),
        ownerEvent("bought", otherContract, 49_000, none),
        ...payouts,
      );

      assert.deepStrictEqual(
        yield* lastTradedRound(evidence.account, null),
        ended && { market: ContractId.make(market), ...ended },
      );
      assert.isNull(
        yield* lastTradedRound(evidence.account, ContractId.make(market)),
      );
    }).pipe(Effect.provide(Ledger.testnet)),
);

const LANDED = 39_215_580n;

it.effect.each([
  { name: "the signed trade", nonce: 1n, output: LANDED },
  {
    name: "the same terms under another signature",
    nonce: 2n,
    output: undefined,
  },
])("reads a receipt only from $name", ({ nonce, output }) =>
  Effect.gen(function* () {
    const { land, rpc } = browserTrader(owner);
    const { intent } = quotedTrade("buy").quoted;

    const signedWith = (used: bigint) => ({
      intent,
      authorization: authorized(
        tradeAuthorization(evidence.account, intent),
        used,
      ).toXdr("base64"),
    });

    const hash = land(signedWith(1n), 9n);

    vi.stubGlobal("fetch", rpc);

    const receipt = Option.getOrUndefined(
      yield* landedTrade(hash, signedWith(nonce)),
    );

    assert.strictEqual(receipt?.output, output);
  }).pipe(Effect.provide(Ledger.testnet)),
);
