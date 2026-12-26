import { Ledger } from "@delfos/account/ledger";
import { ContractId } from "@delfos/account/release";
import {
  createDatabase,
  type TestDatabase,
} from "@delfos/relayer/test/database";
import { assert, it } from "@effect/vitest";
import { Contract, xdr } from "@stellar/stellar-sdk";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { beforeAll } from "vitest";

import { Owner } from "./events.ts";
import { record } from "./index.ts";
import { chart, history, portfolio, positions } from "./reads.ts";
import captured from "./testnet-round.json";

const market = ContractId.make(
  "CB5VXTZXOMZCRVSJX67UVSSMWPSIUHMJDML5QCD3LE767CNRMZJGHQ63",
);

const owner = Owner.make(
  "CDMVQRZ5REU3LGEFINYN5HULAVUT3HSZFKDIUGXLTEHD2W3NXFZAWRDG",
);

const decode = (encoded: string) => xdr.ScVal.fromXdr(encoded, "base64");

const events = captured.map(({ contractId, topic, value, ...stamp }) => ({
  ...stamp,
  contractId: new Contract(contractId),
  topic: topic.map(decode),
  value: decode(value),
}));

let database: TestDatabase;

beforeAll(async () => {
  database = await Effect.runPromise(createDatabase());

  return () => Effect.runPromise(database.drop);
});

it.effect(
  "replays a listed round once and keeps the provider's payout out of the owner's position",
  () =>
    TestClock.setTime(1798249200000).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const trading = record(6445061, 6445066, events.slice(0, 3));

          yield* trading;
          yield* trading;

          const pending = yield* chart(market);

          assert.strictEqual(pending?.status, "pending");
          assert.deepStrictEqual(
            pending?.points.map((point) => point.probabilityBps),
            [5000, 4960],
          );

          yield* record(6445067, 6445120, events.slice(3));

          const held = yield* portfolio(yield* positions(owner));
          const activity = yield* history(owner, null);

          assert.deepStrictEqual(
            held.positions.map(({ yes, no, payout, status }) => ({
              yes,
              no,
              payout,
              status,
            })),
            [{ yes: 0n, no: 39444416n, payout: 0n, status: "final" }],
          );
          assert.deepStrictEqual(
            activity.entries.map(({ kind, final }) => [kind, final?.reason]),
            [["bought", "Higher"]],
          );
        }).pipe(
          Effect.provide(Layer.merge(database.connection(), Ledger.testnet)),
        ),
      ),
    ),
);
