import { Ledger } from "@delfos/account/ledger";
import { eventPlan } from "@delfos/account/trade";
import { ContractId } from "@delfos/account/release";
import {
  createDatabase,
  type TestDatabase,
} from "@delfos/relayer/test/database";
import { assert, it } from "@effect/vitest";
import { Address, Contract, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { beforeEach } from "vitest";

import { indexResponse } from "./api.ts";
import { Owner } from "./events.ts";
import { record } from "./index.ts";
import {
  chart,
  football,
  history,
  portfolio,
  positions,
  recent,
} from "./reads.ts";
import captured from "./test/rounds.json";

const provider = Owner.make(
  "GBOGAJJ6QEQKTO6LJ3T4GIU6DFLASSXA5EML6H5NPQQL4WXI65MLPHAK",
);

const decode = (encoded: string) => xdr.ScVal.fromXdr(encoded, "base64");

const events = captured.map(({ contractId, topic, value, ...stamp }) => ({
  ...stamp,
  contractId: new Contract(contractId),
  topic: topic.map(decode),
  value: decode(value),
}));

const replay = (from: number, through: number) =>
  record(
    from,
    through,
    events.filter(({ ledger }) => ledger >= from && ledger <= through),
  );

let database: TestDatabase;

beforeEach(async () => {
  database = await Effect.runPromise(createDatabase());

  return () => Effect.runPromise(database.drop);
});

it.effect(
  "holds the Void payout until the owner redeems, separately from the pool",
  () =>
    TestClock.setTime(1798150799000).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const owner = Owner.make(
            "CDMVQRZ5REU3LGEFINYN5HULAVUT3HSZFKDIUGXLTEHD2W3NXFZAWRDG",
          );

          const market = ContractId.make(
            "CA5R5IFD2YHU6E2P6FQNIJVYGKC7SDIFOE7DOSEQJLFWRUHJVOJAN7UM",
          );

          const trading = replay(6425377, 6425404);

          yield* trading;
          yield* trading;

          assert.deepStrictEqual((yield* recent).rounds, []);
          yield* TestClock.adjust("1 second");
          const pending = yield* chart(market);
          assert.deepStrictEqual(
            (yield* recent).rounds.map((entry) => [entry.market, entry.final]),
            [[market, null]],
          );

          assert.strictEqual(pending?.phase, "pending");
          assert.deepStrictEqual(
            pending?.points.map((point) => point.probabilityBps),
            [5000, 5098],
          );

          yield* replay(6441921, 6441925);

          assert.strictEqual(
            (yield* recent).rounds[0]?.final?.reason,
            "MissingClose",
          );
          const held = yield* portfolio(yield* positions(owner));

          assert.deepStrictEqual(
            held.positions.map(({ yes, no, payout, phase }) => ({
              yes,
              no,
              payout,
              phase,
            })),
            [{ yes: 98038929n, no: 0n, payout: 49019464n, phase: "final" }],
          );
          assert.deepStrictEqual(yield* positions(provider), []);
          assert.deepStrictEqual((yield* history(provider, null)).entries, []);

          yield* replay(6443653, 6443653);

          assert.deepStrictEqual(yield* positions(owner), []);

          const activity = yield* history(owner, null);

          assert.deepStrictEqual(
            activity.entries.map(({ kind, final }) => [kind, final?.reason]),
            [
              ["redeemed", "MissingClose"],
              ["bought", "MissingClose"],
            ],
          );
        }).pipe(
          Effect.provide(Layer.merge(database.connection(), Ledger.testnet)),
        ),
      ),
    ),
);

it.effect(
  "a full sale closes the position and older history excludes the sale itself",
  () =>
    Effect.gen(function* () {
      const owner = Owner.make(
        "CBAXF72BXXQRKWAYDZBCSTSQ2W56HRWSPAFHZ4RERS7P4LHCEKA37QUM",
      );

      const path = "https://localhost/api/index/history/" + owner;

      const read = (query: string) =>
        indexResponse(new Request(path + query), database.url);

      assert.strictEqual((yield* read("")).status, 503);

      yield* replay(6447937, 6447941);

      assert.deepStrictEqual(yield* positions(owner), []);

      const [sale] = (yield* history(owner, null)).entries;
      assert.strictEqual(sale?.kind, "sold");

      const response = yield* read("?before=" + sale?.id);

      const page = yield* Schema.decodeUnknownEffect(
        Schema.Struct({
          entries: Schema.Array(Schema.Struct({ ledger: Schema.Int })),
        }),
      )(yield* Effect.promise(() => response.json()));

      assert.deepStrictEqual(
        page.entries.map((entry) => entry.ledger),
        [6447940, 6447939],
      );
    }).pipe(Effect.provide(Layer.merge(database.connection(), Ledger.testnet))),
);

it.effect(
  "simultaneous fixtures stay separate and only their event Resolver can finalize them",
  () =>
    Effect.gen(function* () {
      const first = "CA5R5IFD2YHU6E2P6FQNIJVYGKC7SDIFOE7DOSEQJLFWRUHJVOJAN7UM";
      const second = "CDMVQRZ5REU3LGEFINYN5HULAVUT3HSZFKDIUGXLTEHD2W3NXFZAWRDG";

      const stamp = {
        ledger: 42,
        ledgerClosedAt: "2026-12-26T12:00:00Z",
        txHash: "ab".repeat(32),
      };

      const start = 1798286400n;

      const listing = (market: string, id: number) => ({
        ...stamp,
        id: "0000000000000000042-000000000" + id,
        contractId: new Contract(eventPlan.factory),
        topic: [
          xdr.ScVal.scvSymbol("listed"),
          Address.fromString(market).toScVal(),
          nativeToScVal(start, { type: "u64" }),
        ],
        value: nativeToScVal({
          listing: {
            start,
            amount: 2500000000n,
            rules_hash: new Uint8Array(32),
            rules: {
              question: "pl_home_win_v1",
              fixture: {
                id: xdr.ScVal.scvU32(id),
                home: "Home " + id,
                away: "Away " + id,
                kickoff: 1798297200n,
              },
              provider,
              arbiter: eventPlan.deployer,
              resolver: eventPlan.resolver,
              fee_bps: xdr.ScVal.scvU32(100),
              bond: 100000000n,
              window: 3600n,
              deadline: 1798383600n,
            },
          },
        }),
      });

      const finalized = (resolver: string, market: string, id: number) => ({
        ...stamp,
        id: "0000000000000000042-000000000" + id,
        contractId: new Contract(resolver),
        topic: [
          xdr.ScVal.scvSymbol("finalized"),
          Address.fromString(market).toScVal(),
        ],
        value: nativeToScVal({ result: ["No"], reason: ["Arbitrated"] }),
      });

      const pooled = (
        kind: "seeded" | "bought" | "split",
        id: number,
        value: xdr.ScVal,
      ) => ({
        ...stamp,
        id: "0000000000000000042-000000000" + id,
        contractId: new Contract(second),
        topic: [
          xdr.ScVal.scvSymbol(kind),
          Address.fromString(provider).toScVal(),
        ],
        value,
      });

      yield* record(42, 42, [
        listing(first, 1),
        listing(second, 2),
        pooled("seeded", 5, nativeToScVal({ amount: 2500000000n })),
        pooled(
          "bought",
          6,
          nativeToScVal({
            outcome: ["Yes"],
            yes: 1000000000n,
            no: 3000000000n,
            fee: 0n,
            usdc_in: 500000000n,
            net: 500000000n,
            shares_out: 2000000000n,
          }),
        ),
        pooled("split", 7, nativeToScVal({ amount: 100000000n })),
        finalized(eventPlan.resolver, first, 3),
        finalized(
          "CAEF7J4ZAOAU76R5BO2ABY73XPDUPWFMQ5ORO6C7RS3DEWZ4ZYBJDEW5",
          second,
          4,
        ),
      ]);
      assert.deepStrictEqual((yield* recent).rounds, []);
      assert.deepStrictEqual(
        (yield* football).matches.map(({ fixture, final, probabilityBps }) => [
          fixture.id,
          fixture.kickoff,
          final?.result,
          probabilityBps,
        ]),
        [
          [2, 1798297200n, undefined, 7500],
          [1, 1798297200n, "No", null],
        ],
      );
    }).pipe(Effect.provide(database.connection())),
);
