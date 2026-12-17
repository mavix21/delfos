import {
  read,
  trade,
  treasury,
  treasuryPayment,
} from "@delfos/account/test/submissions";
import { NOW } from "@delfos/account/test/trades";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Redacted } from "effect";

import {
  CHARGED,
  PROPOSED_FEE,
  relayerWorld,
  request,
  SEQUENCE,
} from "./test/world.ts";

const world = relayerWorld();

const fees = world.relayer(({ budget }) =>
  Effect.map(budget, ({ charged, reserved }) => ({ charged, reserved })),
);

const interruptions = [
  {
    name: "before the payment is sent",
    when: "before" as const,
    arrange: () => {},
    recovered: "Pending",
    settle: Effect.sync(() => world.land(world.lastSent)),
  },
  {
    name: "after the payment landed but before its acknowledgement",
    when: "after" as const,
    arrange: () => {
      world.chain.submit = () => {
        world.land(world.lastSent);

        return { status: "PENDING" };
      };
    },
    recovered: "Succeeded",
    settle: Effect.void,
  },
];

describe("recovering a payer after a crash", () => {
  it.effect.each(interruptions)(
    "pays one credit when its Worker stops $name",
    ({ when, arrange, recovered, settle }) =>
      Effect.gen(function* () {
        yield* world.startClock;
        arrange();
        const credit = request(treasuryPayment);
        const halt = world.halt("sendTransaction", when);

        yield* Effect.forkChild(world.relayer(({ submit }) => submit(credit)));
        yield* halt.reached;

        const answer = yield* world.relayer(({ submit }) => submit(credit));

        assert.strictEqual(answer._tag, recovered);
        assert.strictEqual(new Set(world.chain.sent).size, 1);

        yield* settle;
        const final = yield* world.relayer(({ submit }) => submit(credit));

        assert.strictEqual(final._tag, "Succeeded");
        assert.strictEqual(world.chain.sent.length, 1);
        assert.deepStrictEqual(yield* fees, { charged: CHARGED, reserved: 0n });
      }),
  );

  it.effect("never sends what a displaced Worker had not journaled", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const stalled = world.halt("simulateTransaction", "before");

      const displaced = yield* Effect.forkChild(
        world.relayer(({ submit }) => submit(request(trade("buy")))),
      );

      yield* stalled.reached;
      yield* world.expireClaims;
      const working = world.halt("simulateTransaction", "before");

      const successor = yield* Effect.forkChild(
        world.relayer(({ submit }) => submit(request(trade("sell")))),
      );

      yield* working.reached;
      yield* stalled.resume;

      assert.strictEqual((yield* Fiber.join(displaced))._tag, "Busy");
      assert.deepStrictEqual(world.chain.sent, []);

      yield* working.resume;

      assert.strictEqual((yield* Fiber.join(successor))._tag, "Pending");
      assert.strictEqual(world.chain.sent.length, 1);
    }),
  );

  it.effect(
    "keeps an uncertain payment's sequence until expiry is proven",
    () =>
      Effect.gen(function* () {
        yield* world.startClock;
        world.chain.submit = () => ({ status: "TRY_AGAIN_LATER" });
        const credit = request(treasuryPayment);
        yield* world.relayer(({ submit }) => submit(credit));
        const uncertain = world.lastSent;

        world.chain.closeTime = NOW + 31n;
        world.chain.oldestCloseTime = NOW + 1n;
        world.chain.sequences.set(treasury, SEQUENCE + 1n);

        const held = yield* world.relayer(({ submit }) => submit(credit));

        const blocked = yield* world.relayer(({ submit }) =>
          submit(request(treasuryPayment)),
        );

        assert.strictEqual(held._tag, "Uncertain");
        assert.strictEqual(blocked._tag, "Busy");
        assert.deepStrictEqual(yield* fees, {
          charged: 0n,
          reserved: PROPOSED_FEE,
        });
        assert.deepStrictEqual(new Set(world.chain.sent), new Set([uncertain]));

        world.chain.sequences.set(treasury, SEQUENCE);

        const replaced = yield* world.relayer(({ submit }) => submit(credit));

        assert.strictEqual(replaced._tag, "Uncertain");
        assert.notStrictEqual(world.lastSent, uncertain);
        assert.strictEqual(
          read(world.lastSent).transaction.sequence,
          read(uncertain).transaction.sequence,
        );
        assert.deepStrictEqual(yield* fees, {
          charged: 0n,
          reserved: PROPOSED_FEE,
        });
      }),
  );

  it.effect("charges a failed trade once and never repeats it", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const purchase = request(trade("buy"));
      yield* world.relayer(({ submit }) => submit(purchase));
      world.land(world.lastSent, "FAILED");

      const answers = yield* Effect.all([
        world.relayer(({ submit }) => submit(purchase)),
        world.relayer(({ submit }) => submit(purchase)),
      ]);

      assert.deepStrictEqual(
        answers.map(({ _tag }) => _tag),
        ["Failed", "Failed"],
      );
      assert.strictEqual(world.chain.sent.length, 1);
      assert.deepStrictEqual(yield* fees, { charged: CHARGED, reserved: 0n });
    }),
  );

  it.effect("retries a payment that failed on the ledger", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const credit = request(treasuryPayment);
      yield* world.relayer(({ submit }) => submit(credit));
      world.land(world.lastSent, "FAILED");

      const retried = yield* world.relayer(({ submit }) => submit(credit));

      assert.strictEqual(retried._tag, "Pending");
      assert.strictEqual(
        read(world.lastSent).transaction.sequence,
        String(SEQUENCE + 2n),
      );
      assert.deepStrictEqual(yield* fees, {
        charged: CHARGED,
        reserved: PROPOSED_FEE,
      });
    }),
  );

  it.effect("keeps the fee reserved until the ledger proves the charge", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const purchase = request(trade("buy"));
      yield* world.relayer(({ submit }) => submit(purchase));
      const envelope = world.lastSent;
      world.land(envelope, "SUCCESS", 0n);

      const answer = yield* world.relayer(({ submit }) => submit(purchase));

      assert.strictEqual(answer._tag, "Succeeded");
      assert.deepStrictEqual(yield* fees, {
        charged: 0n,
        reserved: PROPOSED_FEE,
      });

      world.proveCharge(envelope);
      yield* world.relayer(({ recover }) => recover);

      assert.deepStrictEqual(yield* fees, { charged: CHARGED, reserved: 0n });
    }),
  );

  it.effect("releases nothing when its envelope cannot be opened", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));
      world.land(world.lastSent);

      const failure = yield* Effect.flip(
        world.relayer(({ recover }) => recover, {
          envelopeKey: Redacted.make(btoa("k".repeat(32))),
        }),
      );

      assert.strictEqual(failure._tag, "EnvelopeUnreadable");
      assert.deepStrictEqual(yield* fees, {
        charged: 0n,
        reserved: PROPOSED_FEE,
      });
    }),
  );
});
