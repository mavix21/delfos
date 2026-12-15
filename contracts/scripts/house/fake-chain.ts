import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

import { Effect, Layer, Schema } from "effect";

import {
  ChainUnavailable,
  HouseChain,
  SubmissionUnknown,
  type FactoryConfig,
  type Opening,
  type ResolverConfig,
  type TransactionStatus,
} from "./chain.ts";
import { decodeEnvelope } from "./envelope.ts";
import type { Release, Round } from "./terms.ts";

export interface Ledger {
  now: number;
  pollsBeforeOpening: number;
  opening: Opening;
  code: Map<string, string | null>;
  factoryConfig: FactoryConfig;
  resolverConfig: ResolverConfig;
  registry: Map<number, Round>;
  balance: bigint;
  redirect: string | null;
  fee: number;
  simulation: "succeeds" | "fails";
  submission: "applies" | "lost";
  transactions: Map<string, TransactionStatus>;
}

const POLL_SECONDS = 5;

export const ledgerFor = (release: Release): Ledger => ({
  now: 0,
  pollsBeforeOpening: 0,
  opening: "listable",
  code: new Map([
    [release.factory, release.factory_wasm],
    [release.resolver, release.resolver_wasm],
  ]),
  factoryConfig: {
    provider: release.provider,
    resolver: release.resolver,
    resolver_hash: release.resolver_wasm,
    market_hash: release.market_wasm,
    fee_bps: release.fee_bps,
  },
  resolverConfig: {
    factory: release.factory,
    provider: release.provider,
    length: 300,
  },
  registry: new Map(),
  balance: 0n,
  redirect: null,
  fee: 1_000_000,
  simulation: "succeeds",
  submission: "applies",
  transactions: new Map(),
});

const stellar = (args: ReadonlyArray<string>, input: string) =>
  Effect.callback<string, ChainUnavailable>((resume) => {
    const child = execFile("stellar", [...args], (error, stdout) =>
      resume(
        error === null
          ? Effect.succeed(stdout.trim())
          : Effect.fail(new ChainUnavailable({ operation: args.join(" ") })),
      ),
    );

    child.stdin?.end(input);
  });

const encodedRoundTrip = (json: string) =>
  stellar(["xdr", "encode", "--type", "TransactionEnvelope"], json).pipe(
    Effect.flatMap((xdr) =>
      stellar(
        ["xdr", "decode", "--type", "TransactionEnvelope", "--output", "json"],
        xdr,
      ),
    ),
  );

const contractCall = (
  contract: string,
  name: string,
  args: ReadonlyArray<Schema.Json>,
  calls: ReadonlyArray<Schema.Json>,
) => ({
  function: {
    contract_fn: { contract_address: contract, function_name: name, args },
  },
  sub_invocations: calls,
});

const simulated = (
  release: Release,
  round: Round,
  redirect: string | null,
  fee: number,
) => {
  const amount = { i128: String(round.listing.amount) };

  const listing = {
    contract_address: release.factory,
    function_name: "list_round",
    args: [{ u64: String(round.start) }, amount],
  };

  const transfer = contractCall(
    release.usdc,
    "transfer",
    [
      { address: release.provider },
      { address: redirect ?? round.market },
      amount,
    ],
    [],
  );

  const seed = contractCall(round.market, "seed", [amount], [transfer]);

  return JSON.stringify({
    tx: {
      tx: {
        source_account: release.provider,
        fee,
        seq_num: "7",
        cond: "none",
        memo: "none",
        operations: [
          {
            source_account: null,
            body: {
              invoke_host_function: {
                host_function: { invoke_contract: listing },
                auth: [
                  {
                    credentials: "source_account",
                    root_invocation: {
                      function: { contract_fn: listing },
                      sub_invocations: [seed],
                    },
                  },
                ],
              },
            },
          },
        ],
        ext: "v0",
      },
      signatures: [],
    },
  });
};

export const fakeHouseChain = (
  release: Release,
  round: Round,
  ledger: Ledger,
) =>
  Layer.succeed(
    HouseChain,
    HouseChain.of({
      ledgerTime: Effect.sync(() => ledger.now),
      directCode: (contract) =>
        Effect.succeed(ledger.code.get(contract) ?? null),
      factoryConfig: () => Effect.succeed(ledger.factoryConfig),
      resolverConfig: () => Effect.succeed(ledger.resolverConfig),
      marketAt: (_, start) =>
        Effect.succeed(ledger.registry.get(start)?.market ?? null),
      listing: (_, market) => {
        const listed = [...ledger.registry.values()].find(
          (entry) => entry.market === market,
        );

        return listed === undefined
          ? Effect.fail(new ChainUnavailable({ operation: "read listing" }))
          : Effect.succeed(listed.listing);
      },
      opening: () =>
        Effect.sync(() => {
          if (ledger.pollsBeforeOpening <= 0) return ledger.opening;

          ledger.pollsBeforeOpening -= 1;
          ledger.now += POLL_SECONDS;

          return "missing";
        }),
      balance: () => Effect.sync(() => ledger.balance),
      prepare: () =>
        ledger.simulation === "fails"
          ? Effect.fail(
              new ChainUnavailable({ operation: "simulate the listing" }),
            )
          : encodedRoundTrip(
              simulated(release, round, ledger.redirect, ledger.fee),
            ).pipe(Effect.flatMap(decodeEnvelope)),
      sign: (_, envelope) =>
        Effect.sync(() => {
          const xdr = JSON.stringify(envelope);

          return {
            transaction: createHash("sha256").update(xdr).digest("hex"),
            xdr,
          };
        }),
      submit: (listing) =>
        Effect.gen(function* () {
          ledger.registry.set(round.start, round);
          ledger.balance -= round.listing.amount;
          ledger.transactions.set(listing.transaction, "success");

          if (ledger.submission === "lost") {
            ledger.submission = "applies";

            return yield* new SubmissionUnknown({
              transaction: listing.transaction,
            });
          }
        }),
      status: (transaction) =>
        Effect.sync(() => ledger.transactions.get(transaction) ?? "missing"),
    }),
  );

export const Signed = Schema.Struct({
  tx: Schema.Struct({ tx: Schema.Struct({ cond: Schema.Json }) }),
});
