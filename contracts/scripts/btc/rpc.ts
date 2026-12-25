import { Context, Effect, Layer, Schema } from "effect";

import type { ContractId } from "../release-schema.ts";
import { RpcUnavailable } from "./errors.ts";

export const RPC_URL = "https://soroban-testnet.stellar.org";

const LatestLedger = Schema.Struct({
  sequence: Schema.Int,
  protocolVersion: Schema.Int,
  closeTime: Schema.FiniteFromString,
});

export type LatestLedger = typeof LatestLedger.Type;

const Entry = Schema.Struct({
  key: Schema.String,
  xdr: Schema.String,
  lastModifiedLedgerSeq: Schema.Int,
  liveUntilLedgerSeq: Schema.optionalKey(Schema.Int),
});

const Entries = Schema.Struct({
  latestLedger: Schema.Int,
  entries: Schema.Array(Entry),
});

export type Entries = typeof Entries.Type;

const Retention = Schema.Struct({
  latestLedger: Schema.Int,
  latestLedgerCloseTime: Schema.FiniteFromString,
  oldestLedger: Schema.Int,
});

const ContractEvents = Schema.Struct({
  events: Schema.Array(Schema.Struct({ topicJson: Schema.Array(Schema.Json) })),
});

export type ContractEvent = (typeof ContractEvents.Type)["events"][number];

const LEDGERS_PER_SCAN = 10_000;
const EVENTS_PER_SCAN = 10_000;
const FASTEST_LEDGER_SECONDS = 4;
const RETENTION_MARGIN = 10;

const Response = Schema.Struct({ result: Schema.Json });

export class TestnetRpc extends Context.Service<
  TestnetRpc,
  {
    readonly latestLedger: Effect.Effect<LatestLedger, RpcUnavailable>;
    entries(
      keys: ReadonlyArray<string>,
    ): Effect.Effect<Entries, RpcUnavailable>;
    eventsSince(
      contract: ContractId,
      time: number,
    ): Effect.Effect<ReadonlyArray<ContractEvent>, RpcUnavailable>;
  }
>()("@delfos/contracts/TestnetRpc") {
  static readonly layer = Layer.succeed(
    TestnetRpc,
    TestnetRpc.of({
      latestLedger: call("getLatestLedger", null, LatestLedger),
      entries: (keys) => call("getLedgerEntries", { keys }, Entries),
      eventsSince: Effect.fn("eventsSince")(function* (contract, time) {
        const { latestLedger, latestLedgerCloseTime, oldestLedger } =
          yield* call("getHealth", null, Retention);

        const age = Math.ceil(
          (latestLedgerCloseTime - time) / FASTEST_LEDGER_SECONDS,
        );

        const found: Array<ContractEvent> = [];

        let startLedger = Math.max(
          oldestLedger + RETENTION_MARGIN,
          latestLedger - age,
        );

        for (; startLedger <= latestLedger; startLedger += LEDGERS_PER_SCAN) {
          const { events } = yield* call(
            "getEvents",
            {
              startLedger,
              xdrFormat: "json",
              filters: [{ type: "contract", contractIds: [contract] }],
              pagination: { limit: EVENTS_PER_SCAN },
            },
            ContractEvents,
          );

          found.push(...events);
        }

        return found;
      }),
    }),
  );
}

function call<S extends Schema.Top>(
  method: string,
  params: Schema.Json,
  schema: S,
) {
  const unavailable = () => new RpcUnavailable({ method });

  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(RPC_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal,
      });

      return response.text();
    },
    catch: unavailable,
  }).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Response))),
    Effect.flatMap(({ result }) => Schema.decodeUnknownEffect(schema)(result)),
    Effect.mapError(unavailable),
  );
}
