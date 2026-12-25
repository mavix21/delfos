import { xdr } from "@stellar/stellar-sdk";
import { Effect, Layer, Option } from "effect";

import { Ledger, type LedgerTransaction } from "./ledger.ts";

export interface FakeTestnet {
  passphrase: string;
  protocolVersion: number;
  sponsorFunded: boolean;
  readonly code: Set<string>;
  readonly executables: Map<string, string>;
  readonly views: Map<string, xdr.ScVal>;
  readonly rpc: Map<string, LedgerTransaction>;
  readonly history: Map<string, LedgerTransaction>;
}

export function fakeLedger(testnet: FakeTestnet) {
  const holds = (key: xdr.LedgerKey) =>
    key.type !== "contractCode"
      ? testnet.sponsorFunded
      : testnet.code.has(
          xdr.encodeBytes(key.contractCode.hash.toBytes(), "hex"),
        );

  return Layer.succeed(
    Ledger,
    Ledger.of({
      network: Effect.sync(() => ({
        passphrase: testnet.passphrase,
        protocolVersion: testnet.protocolVersion,
      })),
      exists: (key) => Effect.sync(() => holds(key)),
      latest: Effect.die("The creation path reads no ledger clock"),
      record: () => Effect.die("The creation path records no authorization"),
      enforce: () => Effect.die("The creation path simulates no transaction"),
      simulateRestore: () =>
        Effect.die("The creation path simulates no restore"),
      send: () => Effect.die("The creation path sends nothing"),
      executableHash: (contract) =>
        Effect.sync(() =>
          Option.fromNullishOr(testnet.executables.get(contract)),
        ),
      sharedCodeHash: () => Effect.die("The creation path reads no market"),
      payerSequence: () =>
        Effect.die("The creation path reads no payer sequence"),
      read: (_source, _contract, method) =>
        Effect.sync(() => Option.fromNullishOr(testnet.views.get(method))),
      rpcTransaction: (hash) =>
        Effect.sync(() => ({
          found: Option.fromNullishOr(testnet.rpc.get(hash)),
          latestLedger: 0,
          latestCloseTime: 0n,
          oldestCloseTime: 0n,
        })),
      events: () => Effect.die("The creation path reads no events"),
      historyTransaction: (hash) =>
        Effect.sync(() => Option.fromNullishOr(testnet.history.get(hash))),
    }),
  );
}
