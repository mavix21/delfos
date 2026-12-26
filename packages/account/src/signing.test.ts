import { assert, describe, it } from "@effect/vitest";
import { Address, xdr } from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, vi } from "vitest";

import { type TradeFault, TradeRejected } from "./errors.ts";
import { fakeFetch, type FakeRpc } from "./fake-rpc.ts";
import fixture from "./fixtures/signed-trades.json" with { type: "json" };
import { Ledger } from "./ledger.ts";
import { ContractId } from "./release.ts";
import { connectTrader, type Passkeys } from "./signing.ts";
import { softwarePasskey } from "./software-passkey.ts";
import { eventPlan, offerTrade, type TradeIntent } from "./trade.ts";
import {
  FACTORY,
  MARKET_CODE,
  NOW,
  RP_ID,
  RP_ORIGIN,
  credentials,
  i128,
  invocation,
  market,
  marketCall,
  otherContract,
  payment,
  quoted,
  quotedTrade,
  release,
  struct,
  u64,
  testTrader,
} from "./test/trades.ts";

const passkey = softwarePasskey(RP_ID);

const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const owner = {
  credentialId: bytes(passkey.credentialId),
  publicKey: bytes(passkey.publicKey),
};

const { authorized, derived, evidence, world } = testTrader(owner);

let chain = world();

beforeEach(() => {
  chain = world();
  vi.stubGlobal("fetch", fakeFetch(chain));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const { order, quoted: buy } = quotedTrade("buy");

const trader = (passkeys: Passkeys = passkey.passkeys()) =>
  connectTrader(release, evidence, RP_ORIGIN, passkeys);

const prepared = (passkeys?: Passkeys) =>
  trader(passkeys).pipe(Effect.flatMap(({ prepare }) => prepare(order, buy)));

function footballMarket() {
  chain.views.set(`${FACTORY}.is_market`, xdr.ScVal.scvBool(false));
  chain.shared.set(market, { publisher: eventPlan.factory, code: MARKET_CODE });
  chain.executables.set(eventPlan.factory, eventPlan.factoryHash);
  chain.executables.set(eventPlan.resolver, eventPlan.resolverHash);
  chain.views.set(`${eventPlan.factory}.is_market`, xdr.ScVal.scvBool(true));
  chain.views.set(
    "config",
    struct([
      ["cutoff", u64(NOW + 300n)],
      ["resolver", Address.fromString(eventPlan.resolver).toScVal()],
    ]),
  );
}

const refusals: ReadonlyArray<{
  readonly name: string;
  readonly arrange?: () => void;
  readonly record?: FakeRpc["record"];
  readonly quoted?: Partial<TradeIntent>;
  readonly tag: "TradeRejected" | "AccountRejected";
  readonly reason: TradeFault | "rule";
}> = [
  {
    name: "the event factory names a replacement resolver",
    arrange: () => {
      footballMarket();
      chain.views.set(
        "config",
        struct([
          ["cutoff", u64(NOW + 300n)],
          ["resolver", Address.fromString(otherContract).toScVal()],
        ]),
      );
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the factory does not list the market",
    arrange: () => {
      chain.views.set(`${FACTORY}.is_market`, xdr.ScVal.scvBool(false));
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the market runs other code",
    arrange: () => {
      chain.shared.set(market, { publisher: FACTORY, code: "ab".repeat(32) });
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "another contract publishes the market's code",
    arrange: () => {
      chain.shared.set(market, {
        publisher: release.verifier.address,
        code: MARKET_CODE,
      });
    },
    tag: "TradeRejected",
    reason: "market",
  },
  {
    name: "the quote has already expired",
    arrange: () => {
      chain.closeTime = NOW + 30n;
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote outlives the market",
    arrange: () => {
      chain.views.set("config", struct([["cutoff", u64(NOW + 29n)]]));
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote promises other proceeds than the market",
    quoted: { minOut: buy.intent.minOut - 1n },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote spends more than the customer chose",
    quoted: { amount: buy.intent.amount + 1n },
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the quote stays open longer than the market allows",
    quoted: { expiresAt: NOW + 200n },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the quote gives nothing back",
    arrange: () => {
      chain.views.set("quote_buy", quoted(["shares_out", "0"], "0"));
    },
    tag: "TradeRejected",
    reason: "quote",
  },
  {
    name: "the market quotes nothing",
    arrange: () => {
      chain.views.delete("quote_buy");
    },
    tag: "TradeRejected",
    reason: "refused",
  },
  {
    name: "the ledger refuses the trade",
    record: () => [],
    tag: "TradeRejected",
    reason: "refused",
  },
  {
    name: "the account gained a rule",
    arrange: () => {
      chain.views.set("get_context_rules_count", xdr.ScVal.scvU32(2));
    },
    tag: "AccountRejected",
    reason: "rule",
  },
  {
    name: "the payment is larger than the order",
    record: ({ contract, method, args }) => [
      authorized(
        invocation(contract, method, args, [
          payment(args[0], contract, i128("20000001")),
        ]),
      ),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the payment goes elsewhere",
    record: ({ contract, method, args }) => [
      authorized(
        invocation(contract, method, args, [
          payment(args[0], otherContract, args[2]),
        ]),
      ),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the recorded minimum differs from the quote",
    record: ({ contract, method, args }) => [
      authorized(
        marketCall({
          contract,
          method,
          args: args.with(3, i128("1")),
        }),
      ),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "a second call asks for authority",
    record: (call) => [
      authorized(marketCall(call)),
      authorized(marketCall(call), 2_000n),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the entry has legacy credentials",
    record: (call) => [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
          credentials(derived.account, 1_001n),
        ),
        rootInvocation: marketCall(call),
      }),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
  {
    name: "the entry is for another account",
    record: (call) => [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
          credentials(otherContract, 1_001n),
        ),
        rootInvocation: marketCall(call),
      }),
    ],
    tag: "TradeRejected",
    reason: "authorization",
  },
];

const unwantedPrompt = () => {
  throw new Error("The passkey must not be asked");
};

const lapses: ReadonlyArray<{
  readonly name: string;
  readonly duringPrompt?: () => void;
  readonly beforeConfirm?: () => void;
  readonly reason: string;
}> = [
  {
    name: "the quote expires before the customer confirms",
    duringPrompt: unwantedPrompt,
    beforeConfirm: () => {
      chain.closeTime = NOW + 30n;
    },
    reason: "quote",
  },
  {
    name: "the quote expires while the passkey sheet is open",
    duringPrompt: () => {
      chain.closeTime = NOW + 30n;
    },
    reason: "quote",
  },
  {
    name: "the customer cancels the passkey sheet",
    duringPrompt: () => {
      throw new DOMException("cancelled", "NotAllowedError");
    },
    reason: "cancelled",
  },
  {
    name: "the passkey fails",
    duringPrompt: () => {
      throw new DOMException("broken", "UnknownError");
    },
    reason: "signing",
  },
];

describe("owner-signed trades", () => {
  it.effect(
    "allows time to sign a buy up to cutoff without extending a cash-out",
    () =>
      Effect.gen(function* () {
        const cutoff = NOW + 90n;
        chain.views.set("config", struct([["cutoff", u64(cutoff)]]));
        const sale = quotedTrade("sell");

        const purchase = yield* offerTrade(release, order);
        const cashOut = yield* offerTrade(release, sale.order);

        assert.strictEqual(purchase.intent.expiresAt, cutoff);
        assert.strictEqual(
          cashOut.intent.expiresAt,
          sale.quoted.intent.expiresAt,
        );
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect(
    "an event listing needs its own registry and approved resolver code",
    () =>
      Effect.gen(function* () {
        footballMarket();
        const offer = yield* prepared();
        const signed = yield* offer.confirm;
        assert.strictEqual(
          signed.authorization,
          fixture.trades.buy.authorization,
        );
        chain.executables.set(eventPlan.resolver, "cc".repeat(32));
        const refused = yield* Effect.flip(offerTrade(release, order));
        assert.instanceOf(refused, TradeRejected);
        assert.deepInclude(refused, { reason: "market" });
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect.each(["buy", "sell"] as const)(
    "signs the exact %s the contracts accept",
    (action) =>
      Effect.gen(function* () {
        const { account, prepare } = yield* trader();
        const expected = fixture.trades[action];

        const { order, quoted } = quotedTrade(action);
        const offer = yield* prepare(order, quoted);

        const signed = yield* offer.confirm;

        assert.deepStrictEqual(
          {
            account,
            market,
            verifier: release.verifier.address,
            keyData: passkey.keyData,
            fee: String(offer.fee),
            ...signed,
          },
          {
            account: fixture.account,
            market: fixture.market,
            verifier: fixture.verifier,
            keyData: fixture.keyData,
            ...expected,
          },
        );
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect.each(refusals)(
    "never offers a confirmation when $name",
    ({ arrange, record, quoted, tag, reason }) =>
      Effect.gen(function* () {
        const { prepare } = yield* trader();

        arrange?.();

        if (record) chain.record = record;

        const refusal = yield* Effect.flip(
          prepare(order, { ...buy, intent: { ...buy.intent, ...quoted } }),
        );

        assert.deepInclude(refusal, { _tag: tag });
        assert.strictEqual(
          "reason" in refusal ? refusal.reason : undefined,
          reason,
        );
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect.each(lapses)(
    "signs nothing when $name",
    ({ beforeConfirm, duringPrompt, reason }) =>
      Effect.gen(function* () {
        const offer = yield* prepared(passkey.passkeys(duringPrompt));

        beforeConfirm?.();

        const refusal = yield* Effect.flip(offer.confirm);

        assert.instanceOf(refusal, TradeRejected);
        assert.strictEqual(refusal.reason, reason);
      }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("never connects when the creation history disappears", () =>
    Effect.gen(function* () {
      chain.creationReads = 1;

      const refusal = yield* Effect.flip(trader());

      assert.deepInclude(refusal, { reason: "connection" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("refuses a page outside the relying party", () =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        connectTrader(
          release,
          evidence,
          "http://localhost:5173",
          passkey.passkeys(),
        ),
      );

      assert.deepInclude(refusal, { reason: "connection" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("refuses evidence that names another account", () =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        connectTrader(
          release,
          { ...evidence, account: ContractId.make(otherContract) },
          RP_ORIGIN,
          passkey.passkeys(),
        ),
      );

      assert.deepInclude(refusal, { reason: "connection" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("uses a confirmation only once", () =>
    Effect.gen(function* () {
      let prompt = () => {};
      const offer = yield* prepared(passkey.passkeys(() => prompt()));

      yield* offer.confirm;
      prompt = unwantedPrompt;

      const refusal = yield* Effect.flip(offer.confirm);

      assert.deepInclude(refusal, { reason: "superseded" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );

  it.effect("drops the earlier confirmation when the order changes", () =>
    Effect.gen(function* () {
      const { prepare } = yield* trader(passkey.passkeys(unwantedPrompt));
      const earlier = yield* prepare(order, buy);

      yield* prepare(
        { ...order, outcome: "No" },
        { ...buy, intent: { ...buy.intent, outcome: "No" } },
      );

      const refusal = yield* Effect.flip(earlier.confirm);

      assert.deepInclude(refusal, { reason: "superseded" });
    }).pipe(Effect.provide(Ledger.testnet)),
  );
});
