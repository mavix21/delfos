import { assert, describe, it } from "@effect/vitest";
import {
  authorized,
  footprint,
  ownerSigned,
  read,
  ready,
  trade,
  treasuryPayment,
} from "@delfos/account/test/submissions";
import { marketCall, release } from "@delfos/account/test/trades";
import { Effect, Redacted } from "effect";

import { RelayerMisconfigured, SponsorshipRejected } from "./errors.ts";
import { DAILY_FEE_CEILING } from "./journal.ts";
import { SponsorshipOutcome } from "./relayer.ts";
import {
  CHARGED,
  PROPOSED_FEE,
  relayerWorld,
  request,
  SEQUENCE,
  settings,
} from "./test/world.ts";

const world = relayerWorld();

const misconfigurations = [
  {
    setting: "sponsor key" as const,
    overrides: {
      keys: { ...settings.keys, sponsor: settings.keys.treasury },
    },
  },
  {
    setting: "treasury key" as const,
    overrides: {
      keys: { ...settings.keys, treasury: settings.keys.sponsor },
    },
  },
  {
    setting: "envelope key" as const,
    overrides: { envelopeKey: Redacted.make(btoa("short")) },
  },
  {
    setting: "fee budget" as const,
    overrides: { dailyFeeBudget: DAILY_FEE_CEILING + 1n },
  },
];

describe("submitting through one payer at a time", () => {
  it.effect.each(misconfigurations)(
    "refuses to start with an invalid $setting",
    ({ setting, overrides }) =>
      Effect.gen(function* () {
        const refusal = yield* Effect.flip(
          world.relayer(({ budget }) => budget, overrides),
        );

        assert.deepStrictEqual(refusal, new RelayerMisconfigured({ setting }));
      }),
  );

  it.effect("turns racing duplicates into one transaction", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const purchase = request(trade("buy"));

      yield* Effect.all(
        Array.from({ length: 4 }, () =>
          world.relayer(({ submit }) => submit(purchase)),
        ),
        { concurrency: "unbounded" },
      );

      assert.strictEqual(new Set(world.chain.sent).size, 1);
      world.land(world.lastSent);

      const answers = yield* Effect.all(
        Array.from({ length: 4 }, () =>
          world.relayer(({ submit }) => submit(purchase)),
        ),
      );

      assert.deepStrictEqual(
        new Set(answers.map(({ _tag }) => _tag)),
        new Set(["Succeeded"]),
      );

      const { charged, reserved } = yield* world.relayer(
        ({ budget }) => budget,
      );

      assert.deepStrictEqual(
        { charged, reserved },
        { charged: CHARGED, reserved: 0n },
      );
    }),
  );

  it.effect("answers busy while the payer's envelope is open", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));

      const blocked = yield* world.relayer(({ submit }) =>
        submit(request(trade("sell"))),
      );

      const payout = yield* world.relayer(({ submit }) =>
        submit(request(treasuryPayment)),
      );

      assert.strictEqual(blocked._tag, "Busy");
      assert.strictEqual(payout._tag, "Pending");
    }),
  );

  it.effect("answers busy while the ledger read trails its last sequence", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));
      world.land(world.lastSent);
      world.chain.sequences.set(release.sponsor, SEQUENCE);

      const early = yield* world.relayer(({ submit }) =>
        submit(request(trade("sell"))),
      );

      assert.strictEqual(early._tag, "Busy");
      assert.strictEqual(world.chain.sent.length, 1);
    }),
  );

  it.effect("sponsors an identical purchase under a fresh authorization", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));
      world.land(world.lastSent);

      world.chain.record = (call) => [authorized(marketCall(call), 2_001n)];
      const again = yield* ownerSigned();

      const repeated = yield* world.relayer(({ submit }) =>
        submit(request(again)),
      );

      assert.strictEqual(repeated._tag, "Pending");
      assert.strictEqual(
        read(world.lastSent).transaction.sequence,
        String(SEQUENCE + 2n),
      );
    }),
  );

  it.effect("refuses a request identity bound to other terms", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const purchase = request(trade("buy"));
      yield* world.relayer(({ submit }) => submit(purchase));

      const refusal = yield* Effect.flip(
        world.relayer(({ submit }) =>
          submit({ ...purchase, submission: trade("sell") }),
        ),
      );

      assert.deepStrictEqual(
        refusal,
        new SponsorshipRejected({ reason: "terms" }),
      );
    }),
  );

  it.effect("refuses an authorization nonce bound to another request", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      yield* world.relayer(({ submit }) => submit(request(trade("buy"))));

      const refusal = yield* Effect.flip(
        world.relayer(({ submit }) => submit(request(trade("buy")))),
      );

      assert.deepStrictEqual(
        refusal,
        new SponsorshipRejected({ reason: "nonce" }),
      );
    }),
  );

  it.effect("leaves the payer free when a transaction is not assembled", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const simulated = world.chain.simulated;
      world.chain.simulated = () => ({ error: "HostError" });
      const purchase = request(trade("buy"));

      const refusal = yield* Effect.flip(
        world.relayer(({ submit }) => submit(purchase)),
      );

      assert.strictEqual(refusal._tag, "SubmissionRejected");
      world.chain.simulated = simulated;

      const retried = yield* world.relayer(({ submit }) => submit(purchase));

      assert.strictEqual(retried._tag, "Pending");
    }),
  );

  it.effect("confirms and charges a restore before the original trade", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      world.chain.simulated = () => ({
        ...ready(),
        restorePreamble: {
          transactionData: footprint(0, "2"),
          minResourceFee: "5000",
        },
      });
      world.chain.restored = () => ready(footprint(0, "2"));

      world.chain.submit = () => {
        world.land(world.lastSent);

        return { status: "DUPLICATE" };
      };

      const purchase = request(trade("buy"));

      const restoring = yield* world.relayer(({ submit }) => submit(purchase));

      assert.deepStrictEqual(
        restoring,
        SponsorshipOutcome.Pending({
          hash: world.lastHash,
          purpose: "Restore",
        }),
      );
      world.chain.simulated = () => ready();
      world.chain.submit = () => ({ status: "PENDING" });

      const trading = yield* world.relayer(({ submit }) => submit(purchase));

      assert.deepStrictEqual(
        trading,
        SponsorshipOutcome.Pending({
          hash: world.lastHash,
          purpose: "Operation",
        }),
      );

      const { charged, reserved } = yield* world.relayer(
        ({ budget }) => budget,
      );

      assert.deepStrictEqual(
        { charged, reserved },
        { charged: CHARGED, reserved: PROPOSED_FEE },
      );
    }),
  );

  it.effect("reserves nothing when work in its transaction fails", () =>
    Effect.gen(function* () {
      yield* world.startClock;
      const claimed = "already credited" as const;

      const failure = yield* Effect.flip(
        world.relayer(({ submit }) =>
          submit(request(treasuryPayment), Effect.fail(claimed)),
        ),
      );

      const { reserved } = yield* world.relayer(({ budget }) => budget);

      assert.strictEqual(failure, claimed);
      assert.strictEqual(reserved, 0n);
      assert.deepStrictEqual(world.chain.sent, []);
    }),
  );
});
