import {
  derived,
  read,
  trade,
  withdrawalSigned,
} from "@delfos/account/test/submissions";
import { TradeIntent } from "@delfos/account/trade";
import { assert, describe, it } from "@effect/vitest";
import { xdr } from "@stellar/stellar-sdk";
import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";

import { SponsorshipAnswer } from "../answer.ts";
import {
  gateWorld,
  type SignedTrade,
  type Visitor,
} from "../test/gate-world.ts";
import { logsDuring } from "../test/world.ts";

const world = gateWorld();

const { Busy, Pending, Rejected, Unavailable, Unsettled } =
  SponsorshipAnswer.cases;

const BUSY = Busy.make({ retryAfterSeconds: 5 });

const VENUE = "2001:db8:aa:bb::1";

const VENUE_NEIGHBOUR = "2001:db8:aa:bb:ffff::2";

const withoutDatabase = () => ({
  ...world.env(),
  DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
});

const forged = (record: string) => {
  const [payload = "", seal = ""] = record.split(".");
  const altered = btoa(atob(payload).replace("buy", "sell"));

  return `${altered.replace(/=+$/, "")}.${seal}`;
};

const refusals = [
  {
    name: "another site's page",
    reason: "origin" as const,
    ask: ({ quote }: Visitor) =>
      quote({}, { Origin: "https://elsewhere.example" }),
  },
  {
    name: "a browser without its cookie",
    reason: "browser" as const,
    ask: ({ quote }: Visitor) => quote({}, { Cookie: "" }),
  },
  {
    name: "a missing anti-forgery token",
    reason: "browser" as const,
    ask: ({ quote }: Visitor) => quote({}, { "X-CSRF-Token": "" }),
  },
  {
    name: "a body over 16 KiB",
    reason: "size" as const,
    ask: ({ post }: Visitor) => post("trade", " ".repeat(16 * 1_024 + 1)),
  },
  {
    name: "a client-selected fee",
    reason: "schema" as const,
    ask: ({ quote }: Visitor) => quote({ fee: "1" }),
  },
  {
    name: "a forged quote record",
    reason: "record" as const,
    ask: ({ submit }: Visitor, signed: SignedTrade) =>
      submit({ ...signed, record: forged(signed.record) }),
  },
  {
    name: "terms it did not quote",
    reason: "terms" as const,
    ask: ({ submit }: Visitor, signed: SignedTrade) =>
      submit({ ...signed, intent: { ...signed.intent, amount: "1" } }),
  },
  {
    name: "an authorization it cannot read",
    reason: "authorization" as const,
    ask: ({ submit }: Visitor, signed: SignedTrade) =>
      submit({ ...signed, authorization: "AAAA" }),
  },
];

describe("gating sponsorship requests", () => {
  it.effect("refuses localhost passkeys on a deployed Worker", () =>
    Effect.gen(function* () {
      const { introduce } = world.open();

      assert.strictEqual(
        yield* introduce({ ...world.env(), RELYING_PARTY_ID: "localhost" }),
        "Unavailable",
      );
    }),
  );

  it.effect.each(refusals)(
    "refuses $name before any shared work",
    ({ ask, reason }) =>
      Effect.gen(function* () {
        yield* world.startClock;
        const buyer = yield* world.open().visit();
        const signed = yield* buyer.signed(1_001n);
        const visitor = yield* world.open().visit({ env: withoutDatabase() });

        assert.deepStrictEqual(
          yield* ask(visitor, signed),
          Rejected.make({ reason }),
        );
      }),
  );

  it.effect("calls a trade pending when it cannot read the journal", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const buyer = yield* world.open().visit();
      const signed = yield* buyer.signed(1_001n);
      const visitor = yield* world.open().visit({ env: withoutDatabase() });

      assert.deepStrictEqual(yield* visitor.submit(signed), Pending.make({}));
    }),
  );

  it.effect(
    "keeps a trader buying while others flood from the same address",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;
        const { visit } = world.open();
        const trader = yield* visit({ ip: VENUE });
        const first = yield* trader.signed(1_001n);
        const attacker = yield* visit({ ip: VENUE_NEIGHBOUR });

        yield* Effect.forEach(
          Array.from({ length: 20 }),
          () => attacker.post("trade", "{"),
          { concurrency: 10 },
        );

        const stalled = yield* Effect.forkChild(
          attacker.post("trade", new ReadableStream()),
        );

        yield* Effect.yieldNow;

        const newcomer = yield* visit({ ip: VENUE });
        const flooded = yield* newcomer.quote();
        const bought = yield* trader.submit(first);
        const firstHash = world.lastHash;

        assert.deepStrictEqual(flooded, BUSY);
        assert.deepStrictEqual(bought, Pending.make({ hash: firstHash }));

        world.land(world.lastSent);

        const settled = yield* trader.submit(first);
        const again = yield* trader.submit(yield* trader.signed(2_001n));

        assert.strictEqual(settled._tag, "Settled");
        assert.deepStrictEqual(again, Pending.make({ hash: world.lastHash }));
        assert.notStrictEqual(world.lastHash, firstHash);

        yield* Fiber.interrupt(stalled);
      }),
  );

  it.effect(
    "shows an account its open trade without a cookie until the ledger has it",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;
        const { visit, lookUp } = world.open();
        const trader = yield* visit();

        const signed = yield* trader.signed(1_001n, () => {
          world.chain.closeTime += 60n;
          world.chain.sequence += 20;
        });

        yield* TestClock.adjust("60 seconds");
        const none = Unsettled.make({ trade: null });

        assert.deepStrictEqual(
          yield* lookUp("unsettled", derived.account),
          none,
        );

        assert.strictEqual((yield* trader.submit(signed))._tag, "Pending");
        const { transaction } = read(world.lastSent);
        assert.isAtLeast(
          Number(transaction.timeBounds?.maxTime) -
            Number(world.chain.closeTime),
          29,
        );

        assert.deepStrictEqual(
          yield* lookUp("unsettled", derived.account),
          Unsettled.make({
            trade: {
              hash: world.lastHash,
              intent: yield* Schema.decodeEffect(TradeIntent)(signed.intent),
            },
          }),
        );
        assert.deepStrictEqual(
          yield* lookUp("unsettled", signed.intent.market),
          none,
        );

        world.land(world.lastSent);

        assert.deepStrictEqual(
          yield* lookUp("unsettled", derived.account),
          none,
        );
      }),
  );

  it.effect("returns proven trade expiry even when sponsorship pauses", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const trader = yield* world.open().visit();
      const signed = yield* trader.signed(1_001n);

      world.chain.submit = () => ({
        status: "ERROR",
        errorResultXdr: new xdr.TransactionResult({
          feeCharged: xdr.Int64(0),
          result: xdr.TransactionResultResult.txTooLate(),
          ext: xdr.TransactionResultExt.v0(),
        }).toXdr("base64"),
      });

      assert.deepStrictEqual(yield* trader.submit(signed), Pending.make({}));
      world.chain.closeTime += 31n;
      yield* world.setPaused("sponsorship", true);

      assert.strictEqual((yield* trader.submit(signed))._tag, "Expired");
      assert.strictEqual((yield* trader.submit(signed))._tag, "Expired");
    }),
  );

  it.effect("sends one withdrawal per signature, exactly as signed", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const owner = yield* world.open().visit();

      const { _tag, ...signed } = yield* withdrawalSigned({
        memo: 7n,
        amount: 30_000_000n,
      });

      const body = { requestId: crypto.randomUUID(), ...signed };

      const altered = {
        ...body,
        withdrawal: { ...body.withdrawal, amount: "1" },
      };

      assert.deepStrictEqual(
        yield* owner.post("withdrawal", JSON.stringify(altered)),
        Rejected.make({ reason: "authorization" }),
      );

      const sent = yield* owner.post("withdrawal", JSON.stringify(body));
      const pending = Pending.make({ hash: world.lastHash });

      assert.deepStrictEqual(sent, pending);
      assert.deepStrictEqual(
        yield* owner.post("withdrawal", JSON.stringify(body)),
        pending,
      );

      world.land(world.lastSent);

      const landed = yield* owner.post("withdrawal", JSON.stringify(body));

      assert.strictEqual(landed._tag, "Settled");
    }),
  );

  it.effect(
    "reports an unsent withdrawal expired once its signature lapses, even when paused",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;
        const owner = yield* world.open().visit();

        const { _tag, ...signed } = yield* withdrawalSigned({
          memo: 8n,
          amount: 30_000_000n,
        });

        const body = JSON.stringify({
          requestId: crypto.randomUUID(),
          ...signed,
        });

        yield* world.setPaused("sponsorship", true);
        assert.strictEqual(
          (yield* owner.post("withdrawal", body))._tag,
          "Unavailable",
        );

        world.chain.sequence += 60;
        assert.strictEqual(
          (yield* owner.post("withdrawal", body))._tag,
          "Expired",
        );
      }),
  );

  it.effect("serves only accounts with a verified creation", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const { visit, lookUp } = world.open();
      const visitor = yield* visit();
      const account = trade("buy").intent.market;
      const refused = Rejected.make({ reason: "account" });

      assert.deepStrictEqual(yield* visitor.quote({ account }), refused);
      assert.deepStrictEqual(yield* lookUp("owner", account), refused);

      const { _tag, ...signed } = yield* withdrawalSigned({
        memo: 9n,
        amount: 30_000_000n,
      });

      const creation = { ...signed.creation, transactionHash: "ab".repeat(32) };

      assert.deepStrictEqual(
        yield* visitor.post(
          "withdrawal",
          JSON.stringify({
            requestId: crypto.randomUUID(),
            ...signed,
            creation,
          }),
        ),
        refused,
      );
    }),
  );

  it.effect("withholds quotes when registration records are unavailable", () =>
    Effect.gen(function* () {
      const visitor = yield* world
        .open({ fixture: false })
        .visit({ env: withoutDatabase() });

      assert.deepStrictEqual(yield* visitor.quote(), Unavailable.make({}));
    }),
  );

  it.effect("reports its health without naming anyone", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const { visit, report } = world.open();
      const visitor = yield* visit();
      yield* visitor.post("quote", "{");
      yield* visitor.submit(yield* visitor.signed(1_001n));

      const { logs } = yield* logsDuring(
        Effect.gen(function* () {
          const reporting = yield* Effect.forkChild(report);

          yield* world.passAfterAsleep(1, 10);
          yield* Fiber.join(reporting);
        }),
      );

      assert.deepStrictEqual(logs, [
        {
          answers: {
            Browser: 1,
            "Rejected.schema": 1,
            Quoted: 1,
            Pending: 1,
          },
          capacity: {
            queue: { waiting: 0, oldestSeconds: 0 },
            remainingFeeStroops: "1999985000",
            feeBudgetExhausted: false,
            sponsorshipPaused: false,
            fundingPaused: false,
          },
        },
      ]);
    }),
  );
});
