import { createDatabase } from "@delfos/relayer/test/database";
import { assert, it } from "@effect/vitest";
import type { rpc } from "@stellar/stellar-sdk";
import { Effect, Layer } from "effect";

import { advance } from "./index.ts";
import { EventSource } from "./scan.ts";

it.effect("keeps indexing when testnet refuses to scan a wide range", () =>
  Effect.gen(function* () {
    const database = yield* Effect.acquireRelease(
      createDatabase(),
      ({ drop }) => drop,
    );

    const health = {
      status: "healthy" as const,
      oldestLedger: 1000,
      latestLedger: 9000,
      latestLedgerCloseTime: "1798286400",
      oldestLedgerCloseTime: "1798286000",
      ledgerRetentionWindow: 8000,
    };

    const getEvents = (request: rpc.Api.GetEventsRequest) =>
      (request.endLedger ?? Infinity) - (request.startLedger ?? 0) > 100
        ? Promise.reject(new Error("request exceeded processing limit"))
        : Promise.resolve({ ...health, events: [], cursor: "" });

    const testnet = Layer.succeed(
      EventSource,
      EventSource.of({
        getHealth: () => Promise.resolve(health),
        getEvents,
      }),
    );

    const step = advance.pipe(
      Effect.provide(Layer.merge(testnet, database.connection())),
    );

    const first = yield* step;
    const second = yield* step;

    assert.strictEqual(first?.start, health.oldestLedger);
    assert.strictEqual(second?.start, (first?.through ?? 0) + 1);
    assert.isAbove(second?.through ?? 0, first?.through ?? 0);
  }),
);
