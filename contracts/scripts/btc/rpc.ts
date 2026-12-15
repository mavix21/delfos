import { Context, Effect, Layer, Schema } from "effect";

import { RpcUnavailable } from "./errors.ts";

export const RPC_URL = "https://soroban-testnet.stellar.org";
const KEYS_PER_CALL = 200;

const LatestLedger = Schema.Struct({
  sequence: Schema.Int,
  protocolVersion: Schema.Int,
  closeTime: Schema.FiniteFromString,
});

export type LatestLedger = typeof LatestLedger.Type;

const Entry = Schema.Struct({
  key: Schema.String,
  xdr: Schema.String,
  liveUntilLedgerSeq: Schema.optionalKey(Schema.Int),
});

const Entries = Schema.Struct({
  latestLedger: Schema.Int,
  entries: Schema.Array(Entry),
});

export type Entries = typeof Entries.Type;

const Response = Schema.Struct({ result: Schema.Json });

export class TestnetRpc extends Context.Service<
  TestnetRpc,
  {
    readonly latestLedger: Effect.Effect<LatestLedger, RpcUnavailable>;
    entries(
      keys: ReadonlyArray<string>,
    ): Effect.Effect<Entries, RpcUnavailable>;
  }
>()("@delfos/contracts/TestnetRpc") {
  static readonly layer = Layer.succeed(
    TestnetRpc,
    TestnetRpc.of({
      latestLedger: call("getLatestLedger", null, LatestLedger),
      entries: (keys) =>
        call(
          "getLedgerEntries",
          { keys: keys.slice(0, KEYS_PER_CALL) },
          Entries,
        ),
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
