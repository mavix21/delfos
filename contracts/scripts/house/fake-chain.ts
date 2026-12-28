import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

import { Clock, Effect, Layer, Schema } from "effect";

import { ContractId, Digest, TESTNET_USDC } from "../release-schema.ts";
import { TestnetRpc } from "../btc/rpc.ts";
import {
  CallRefused,
  ChainUnavailable,
  HouseChain,
  SubmissionUnknown,
  type FactoryConfig,
  type Finality,
  type Fixing,
  type ResolverConfig,
  type Shares,
  type TransactionStatus,
} from "./chain.ts";
import { decodeEnvelope } from "./envelope.ts";
import { instanceKeyXdr } from "./identity.ts";
import {
  BTC_SEED,
  HouseAccount,
  roundOf,
  type Release,
  type Round,
} from "./terms.ts";

export const START = 1_800_000_000;

export const RELEASE: Release = {
  network: "testnet",
  factory: ContractId.make(
    "CBU3SSEHZVGZDQDQDMVI3JFBSGAOHPUY3SQTW6ROLDPC2LYSRV562VZF",
  ),
  resolver: ContractId.make(
    "CCB5NJ32SJYUFHHEZUMJSJECPLWJ3LPIVSDKYGC67BOGY3TY2LCELHL6",
  ),
  usdc: TESTNET_USDC,
  provider: HouseAccount.make(
    "GAV4FAALGMLOACJAT76XK7NLDHGPBLUEXR5OSBSU4HUBOEWSOD3FH6AH",
  ),
  fee_bps: 100,
  factory_wasm: Digest.make("aa".repeat(32)),
  resolver_wasm: Digest.make("bb".repeat(32)),
  market_wasm: Digest.make("cc".repeat(32)),
};

export const ROUND = roundOf(RELEASE, START);

export interface Ledger {
  now: number;
  publicationDelay: number;
  fixings: Map<number, Fixing & { readonly visibleFrom: number }>;
  finality: Map<string, Finality>;
  returnedPools: Set<string>;
  positions: Map<string, Map<string, Shares>>;
  refusedOwners: Set<string>;
  stuckMarkets: Set<string>;
  unreadableMarkets: Set<string>;
  stateReadSeconds: number;
  submissionSeconds: number;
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
  codec: (json: string) => Effect.Effect<string, ChainUnavailable>;
}

const NOTHING: Shares = { yes: 0n, no: 0n };

const PRIMARY_UNAVAILABLE = 205;
const TRUSTLINE_MISSING = 13;
const CAPTURE_GRACE = 900;
const LEDGER = 5_000_000;
const LEDGERS_SINCE_RELEASE = 5_000;

export const AGREEING: Fixing = { redstone: "Agreeing", chainlink: "Agreeing" };

export const ledgerFor = (release: Release): Ledger => ({
  now: 0,
  publicationDelay: 0,
  fixings: new Map(),
  finality: new Map(),
  returnedPools: new Set(),
  positions: new Map(),
  refusedOwners: new Set(),
  stuckMarkets: new Set(),
  unreadableMarkets: new Set(),
  stateReadSeconds: 0,
  submissionSeconds: 0,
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
  codec: encodedRoundTrip,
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

const unsigned = (
  source: string,
  fee: number,
  invocation: Schema.Json,
  auth: ReadonlyArray<Schema.Json>,
) =>
  JSON.stringify({
    tx: {
      tx: {
        source_account: source,
        fee,
        seq_num: "7",
        cond: "none",
        memo: "none",
        operations: [
          {
            source_account: null,
            body: {
              invoke_host_function: {
                host_function: { invoke_contract: invocation },
                auth,
              },
            },
          },
        ],
        ext: "v0",
      },
      signatures: [],
    },
  });

const simulatedListing = (release: Release, round: Round, ledger: Ledger) => {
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
      { address: ledger.redirect ?? round.market },
      amount,
    ],
    [],
  );

  const seed = contractCall(round.market, "seed", [amount], [transfer]);

  return unsigned(release.provider, ledger.fee, listing, [
    {
      credentials: "source_account",
      root_invocation: {
        function: { contract_fn: listing },
        sub_invocations: [seed],
      },
    },
  ]);
};

const permissionlessArgs = (name: string, argument = "") => {
  if (name === "fix") return [{ u64: argument }];

  return argument === "" ? [] : [{ address: argument }];
};

const Sent = Schema.fromJsonString(
  Schema.Struct({
    tx: Schema.Struct({
      tx: Schema.Struct({
        operations: Schema.Tuple([
          Schema.Struct({
            body: Schema.Struct({
              invoke_host_function: Schema.Struct({
                host_function: Schema.Struct({
                  invoke_contract: Schema.Struct({
                    contract_address: Schema.String,
                    function_name: Schema.String,
                    args: Schema.Array(
                      Schema.Record(Schema.String, Schema.String),
                    ),
                  }),
                }),
              }),
            }),
          }),
        ]),
      }),
    }),
  }),
);

const ledgerNow = (ledger: Ledger) =>
  Effect.map(
    Clock.currentTimeMillis,
    (millis) => ledger.now + Math.floor(millis / 1000),
  );

export const fakeTestnetRpc = (release: Release, ledger: Ledger) =>
  Layer.succeed(
    TestnetRpc,
    TestnetRpc.of({
      latestLedger: Effect.map(ledgerNow(ledger), (closeTime) => ({
        sequence: LEDGER,
        protocolVersion: 30,
        closeTime,
      })),
      entries: (keys) =>
        Effect.sync(() => {
          const markets = [...ledger.registry.values()].map(
            ({ market }) => market,
          );

          const deployed = new Set(
            [release.factory, ...markets].map(instanceKeyXdr),
          );

          return {
            latestLedger: LEDGER,
            entries: keys.flatMap((key) =>
              deployed.has(key)
                ? [
                    {
                      key,
                      xdr: "",
                      lastModifiedLedgerSeq: LEDGER - LEDGERS_SINCE_RELEASE,
                    },
                  ]
                : [],
            ),
          };
        }),
      eventsSince: (market) =>
        Effect.sync(() =>
          [...(ledger.positions.get(market)?.keys() ?? [])].map((owner) => ({
            topicJson: [{ symbol: "bought" }, { address: owner }],
          })),
        ),
    }),
  );

export const fakeHouseChain = (release: Release, ledger: Ledger) => {
  const roundAt = (market: string) =>
    [...ledger.registry.values()].find((round) => round.market === market);

  const refusal = Effect.fn("refusal")(function* (
    name: string,
    argument: string,
  ) {
    if (ledger.stuckMarkets.has(argument)) return yield* Effect.never;

    if (name === "redeem_for" && ledger.refusedOwners.has(argument)) {
      return yield* new CallRefused({
        operation: `simulate ${name}`,
        code: TRUSTLINE_MISSING,
      });
    }

    const now = yield* ledgerNow(ledger);
    const listed = roundAt(argument);
    const at = listed === undefined ? Number(argument) : listed.listing.cutoff;

    const isKnown =
      ledger.fixings.has(at) || now >= at + ledger.publicationDelay;

    const isRefused =
      (name === "fix" && !isKnown) ||
      (name === "resolve" && !isKnown && now < at + CAPTURE_GRACE);

    if (isRefused) {
      return yield* new CallRefused({
        operation: `simulate ${name}`,
        code: PRIMARY_UNAVAILABLE,
      });
    }
  });

  const apply = Effect.fn("apply")(function* (xdr: string) {
    const sent = yield* Schema.decodeEffect(Sent)(xdr);
    const [{ body }] = sent.tx.tx.operations;
    const call = body.invoke_host_function.host_function.invoke_contract;
    const now = yield* ledgerNow(ledger);
    const [argument = {}] = call.args;

    if (call.function_name === "list_round") {
      const round = roundOf(release, Number(argument["u64"]));

      ledger.registry.set(round.start, round);
      ledger.balance -= round.listing.amount;
    }

    if (call.function_name === "fix") {
      ledger.fixings.set(Number(argument["u64"]), {
        ...AGREEING,
        visibleFrom: now,
      });
    }

    if (call.function_name === "resolve") {
      const market = argument["address"] ?? "";
      const cutoff = roundAt(market)?.listing.cutoff ?? 0;

      ledger.finality.set(market, ledger.fixings.has(cutoff) ? "Yes" : "Void");
    }

    if (call.function_name === "redeem_pool") {
      ledger.returnedPools.add(call.contract_address);
      ledger.balance += BTC_SEED;
    }

    if (call.function_name === "redeem_for") {
      ledger.positions
        .get(call.contract_address)
        ?.set(argument["address"] ?? "", NOTHING);
    }
  });

  return Layer.succeed(
    HouseChain,
    HouseChain.of({
      ledgerTime: ledgerNow(ledger),
      directCode: (contract) =>
        Effect.succeed(ledger.code.get(contract) ?? null),
      factoryConfig: () => Effect.succeed(ledger.factoryConfig),
      resolverConfig: () => Effect.succeed(ledger.resolverConfig),
      marketAt: (_, start) =>
        Effect.sync(() => ledger.registry.get(start)?.market ?? null),
      listing: (_, market) => {
        const listed = roundAt(market);

        return listed === undefined
          ? Effect.fail(new ChainUnavailable({ operation: "read listing" }))
          : Effect.succeed(listed.listing);
      },
      fixing: (_, at) =>
        Effect.map(ledgerNow(ledger), (now) => {
          const recorded = ledger.fixings.get(at);

          return recorded === undefined || now < recorded.visibleFrom
            ? null
            : { redstone: recorded.redstone, chainlink: recorded.chainlink };
        }),
      state: (market) =>
        Effect.gen(function* () {
          if (ledger.unreadableMarkets.has(market)) {
            return yield* new ChainUnavailable({ operation: "read state" });
          }

          const supply = { ...NOTHING };

          if (!ledger.returnedPools.has(market)) {
            supply.yes += BTC_SEED;
            supply.no += BTC_SEED;
          }

          for (const { yes, no } of ledger.positions.get(market)?.values() ??
            []) {
            supply.yes += yes;
            supply.no += no;
          }

          return { finality: ledger.finality.get(market) ?? "Open", supply };
        }).pipe(Effect.delay(`${ledger.stateReadSeconds} seconds`)),
      position: (market, owner) =>
        Effect.sync(() => ledger.positions.get(market)?.get(owner) ?? NOTHING),
      isPoolFunded: (market) =>
        Effect.sync(() => !ledger.returnedPools.has(market)),
      balance: () => Effect.sync(() => ledger.balance),
      prepare: ({ contract, signer, call: [name, , argument = ""] }) =>
        Effect.gen(function* () {
          if (ledger.simulation === "fails") {
            return yield* new ChainUnavailable({
              operation: `simulate ${name}`,
            });
          }

          yield* refusal(name, argument);

          const json =
            name === "list_round"
              ? simulatedListing(
                  release,
                  roundOf(release, Number(argument)),
                  ledger,
                )
              : unsigned(
                  signer,
                  ledger.fee,
                  {
                    contract_address: contract,
                    function_name: name,
                    args: permissionlessArgs(name, argument),
                  },
                  [],
                );

          return yield* decodeEnvelope(yield* ledger.codec(json));
        }),
      sign: (_, envelope) =>
        Effect.sync(() => {
          const xdr = JSON.stringify(envelope);

          return {
            transaction: createHash("sha256").update(xdr).digest("hex"),
            xdr,
          };
        }),
      submit: ({ transaction, xdr }) =>
        Effect.gen(function* () {
          yield* Effect.sleep(`${ledger.submissionSeconds} seconds`);
          yield* apply(xdr).pipe(Effect.orDie);

          ledger.transactions.set(transaction, "success");

          if (ledger.submission === "lost") {
            ledger.submission = "applies";

            return yield* new SubmissionUnknown({ transaction });
          }
        }),
      charge: (transaction) =>
        Effect.sync(() =>
          ledger.transactions.has(transaction)
            ? {
                succeeded: ledger.transactions.get(transaction) === "success",
                fee: ledger.fee,
              }
            : null,
        ),
      status: (transaction) =>
        Effect.sync(() => ledger.transactions.get(transaction) ?? "missing"),
    }),
  );
};

export const Signed = Schema.Struct({
  tx: Schema.Struct({ tx: Schema.Struct({ cond: Schema.Json }) }),
});
