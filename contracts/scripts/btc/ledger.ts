import { Effect, Schema } from "effect";

import { Digest } from "../release-schema.ts";
import { TestnetRpc } from "./rpc.ts";
import { decodeXdr, encodeXdr } from "./stellar.ts";

export const instanceKey = (contract: string): Schema.Json => ({
  contract_data: {
    contract,
    key: "ledger_key_contract_instance",
    durability: "persistent",
  },
});

export const codeKey = (hash: string): Schema.Json => ({
  contract_code: { hash },
});

export const executableRefKey = (
  contract: string,
  tag: string,
): Schema.Json => ({
  contract_data: {
    contract,
    key: { executable_tag: tag },
    durability: "persistent",
  },
});

export const accountKey = (account: string): Schema.Json => ({
  account: { account_id: account },
});

export interface LedgerState {
  readonly latestLedger: number;
  readonly entries: ReadonlyArray<{
    readonly key: string;
    readonly value: string | null;
    readonly liveUntil: number | null;
  }>;
}

export const ledgerState = Effect.fn("ledgerState")(function* (
  keys: ReadonlyArray<Schema.Json>,
) {
  const rpc = yield* TestnetRpc;

  const encoded = yield* Effect.forEach(keys, (key) =>
    encodeXdr("LedgerKey", key),
  );

  const found = yield* rpc.entries(encoded);
  const byKey = new Map(found.entries.map((entry) => [entry.key, entry]));

  return {
    latestLedger: found.latestLedger,
    entries: encoded.map((key) => ({
      key,
      value: byKey.get(key)?.xdr ?? null,
      liveUntil: byKey.get(key)?.liveUntilLedgerSeq ?? null,
    })),
  } satisfies LedgerState;
});

const valueOf = Effect.fn("valueOf")(function* (key: Schema.Json) {
  const [entry] = (yield* ledgerState([key])).entries;

  return entry?.value ?? null;
});

const Instance = Schema.Struct({
  contract_data: Schema.Struct({
    val: Schema.Struct({
      contract_instance: Schema.Struct({ executable: Schema.Json }),
    }),
  }),
});

const DirectWasm = Schema.Struct({ wasm: Digest });

export const decodeInstanceWasm = Effect.fn("decodeInstanceWasm")(function* (
  value: string,
) {
  const entry = yield* decodeXdr("LedgerEntryData", Instance, value);
  const { executable } = entry.contract_data.val.contract_instance;

  return Schema.is(DirectWasm)(executable) ? executable.wasm : null;
});

export const instanceWasm = Effect.fn("instanceWasm")(function* (
  contract: string,
) {
  const value = yield* valueOf(instanceKey(contract));

  return value === null
    ? { deployed: false as const }
    : { deployed: true as const, wasm: yield* decodeInstanceWasm(value) };
});

export const codeExists = Effect.fn("codeExists")(function* (hash: string) {
  return (yield* valueOf(codeKey(hash))) !== null;
});

const Reference = Schema.Struct({
  contract_data: Schema.Struct({ val: Schema.Struct({ bytes: Digest }) }),
});

export const executableRef = Effect.fn("executableRef")(function* (
  contract: string,
  tag: string,
) {
  const value = yield* valueOf(executableRefKey(contract, tag));

  if (value === null) return null;

  const entry = yield* decodeXdr("LedgerEntryData", Reference, value);

  return entry.contract_data.val.bytes;
});
