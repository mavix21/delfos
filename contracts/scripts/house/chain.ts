import { Context, Effect, Layer, Schema } from "effect";

import { ContractId, Digest, TESTNET_FLAGS } from "../release-schema.ts";
import { StellarCli } from "../stellar-cli.ts";
import {
  decodeEnvelope,
  type Envelope,
  type EnvelopeRejected,
} from "./envelope.ts";
import { TESTNET_PASSPHRASE } from "./identity.ts";
import type { Listing } from "./terms.ts";

export class ChainUnavailable extends Schema.TaggedError<ChainUnavailable>()(
  "ChainUnavailable",
  { operation: Schema.String },
) {
  override get message() {
    return `Could not ${this.operation}. This says nothing about the ledger`;
  }
}

export class SubmissionUnknown extends Schema.TaggedError<SubmissionUnknown>()(
  "SubmissionUnknown",
  { transaction: Schema.String },
) {
  override get message() {
    return `Transaction ${this.transaction} was sent but not confirmed`;
  }
}

export interface FactoryConfig {
  readonly provider: string;
  readonly resolver: string;
  readonly resolver_hash: string;
  readonly market_hash: string;
  readonly fee_bps: number;
}

export interface ResolverConfig {
  readonly factory: string;
  readonly provider: string;
  readonly length: number;
}

export class CallRefused extends Schema.TaggedError<CallRefused>()(
  "CallRefused",
  { operation: Schema.String, code: Schema.Int },
) {
  override get message() {
    return `Could not ${this.operation}: a contract refused it with error ${this.code}`;
  }
}

const Verdict = Schema.Literals([
  "Agreeing",
  "Divergent",
  "Invalid",
  "Future",
  "Stale",
  "Late",
]);

export type Check = typeof Verdict.Type | "Unavailable";

export interface Fixing {
  readonly redstone: Check;
  readonly chainlink: Check;
}

const Resolution = Schema.Literals(["Yes", "No", "Void"]);

export type Finality = "Open" | typeof Resolution.Type;

export interface Shares {
  readonly yes: bigint;
  readonly no: bigint;
}

export interface MarketState {
  readonly finality: Finality;
  readonly supply: Shares;
}

export type TransactionStatus = "success" | "failed" | "missing";

export interface SignedTransaction {
  readonly transaction: string;
  readonly xdr: string;
}

export interface Invocation {
  readonly contract: ContractId;
  readonly signer: string;
  readonly call: readonly [name: string, ...args: ReadonlyArray<string>];
}

export class HouseChain extends Context.Service<
  HouseChain,
  {
    readonly ledgerTime: Effect.Effect<number, ChainUnavailable>;
    directCode(
      contract: ContractId,
    ): Effect.Effect<string | null, ChainUnavailable>;
    factoryConfig(
      factory: ContractId,
    ): Effect.Effect<FactoryConfig, ChainUnavailable>;
    resolverConfig(
      resolver: ContractId,
    ): Effect.Effect<ResolverConfig, ChainUnavailable>;
    marketAt(
      factory: ContractId,
      start: number,
    ): Effect.Effect<ContractId | null, ChainUnavailable>;
    listing(
      factory: ContractId,
      market: ContractId,
    ): Effect.Effect<Listing, ChainUnavailable>;
    fixing(
      resolver: ContractId,
      at: number,
    ): Effect.Effect<Fixing | null, ChainUnavailable>;
    state(market: ContractId): Effect.Effect<MarketState, ChainUnavailable>;
    position(
      market: ContractId,
      owner: string,
    ): Effect.Effect<Shares, ChainUnavailable>;
    isPoolFunded(market: ContractId): Effect.Effect<boolean, ChainUnavailable>;
    balance(
      usdc: ContractId,
      holder: string,
    ): Effect.Effect<bigint, ChainUnavailable>;
    prepare(
      invocation: Invocation,
    ): Effect.Effect<
      Envelope,
      ChainUnavailable | CallRefused | EnvelopeRejected
    >;
    sign(
      signer: string,
      envelope: Schema.Json,
    ): Effect.Effect<SignedTransaction, ChainUnavailable>;
    submit(signed: SignedTransaction): Effect.Effect<void, SubmissionUnknown>;
    status(
      transaction: string,
    ): Effect.Effect<TransactionStatus, ChainUnavailable>;
  }
>()("@delfos/contracts/HouseChain") {
  static readonly cli = (reader: string) =>
    Layer.effect(
      HouseChain,
      Effect.gen(function* () {
        const stellar = yield* StellarCli;

        const decode = <S extends Schema.Top>(operation: string, schema: S) =>
          Effect.fn(function* (output: string) {
            return yield* Schema.decodeUnknownEffect(
              Schema.fromJsonString(schema),
            )(output).pipe(
              Effect.mapError(() => new ChainUnavailable({ operation })),
            );
          });

        const read = <S extends Schema.Top>(
          operation: string,
          schema: S,
          args: ReadonlyArray<string>,
        ) =>
          stellar.run(args).pipe(
            Effect.mapError(() => new ChainUnavailable({ operation })),
            Effect.flatMap(decode(operation, schema)),
          );

        const lookup = <S extends Schema.Top>(
          operation: string,
          schema: S,
          args: ReadonlyArray<string>,
          absence: string,
        ) =>
          stellar.run(args).pipe(
            Effect.flatMap(decode(operation, schema)),
            Effect.map((found) => ({ found })),
            Effect.catchTag("StellarCliError", (error) =>
              error.detail.includes(absence)
                ? Effect.succeed(null)
                : Effect.fail(new ChainUnavailable({ operation })),
            ),
          );

        const invocation = (
          contract: ContractId,
          call: ReadonlyArray<string>,
        ) => [
          "contract",
          "invoke",
          "--id",
          contract,
          "--source-account",
          reader,
          "--send=no",
          ...TESTNET_FLAGS,
          "--",
          ...call,
        ];

        const invoke = <S extends Schema.Top>(
          contract: ContractId,
          schema: S,
          call: ReadonlyArray<string>,
        ) =>
          read(
            `call ${call[0]} on ${contract}`,
            schema,
            invocation(contract, call),
          );

        const run = (
          operation: string,
          args: ReadonlyArray<string>,
          input?: string,
        ) =>
          stellar
            .run(args, input)
            .pipe(Effect.mapError(() => new ChainUnavailable({ operation })));

        const simulate = (operation: string, signer: string, built: string) =>
          stellar
            .run(
              ["tx", "simulate", "--source-account", signer, ...TESTNET_FLAGS],
              built,
            )
            .pipe(
              Effect.mapError(({ detail }) => {
                const code = CONTRACT_ERROR.exec(detail)?.[1];

                return code === undefined
                  ? new ChainUnavailable({ operation })
                  : new CallRefused({ operation, code: Number(code) });
              }),
            );

        return HouseChain.of({
          ledgerTime: Effect.gen(function* () {
            const latest = yield* read(
              "read the latest ledger",
              Schema.Struct({ sequence: Schema.Int }),
              ["ledger", "latest", "--output", "json", ...TESTNET_FLAGS],
            );

            const closed = yield* read(
              "read the latest ledger time",
              Schema.Struct({ latestLedgerCloseTime: Schema.Int }),
              [
                "ledger",
                "fetch",
                String(latest.sequence),
                "--output",
                "json",
                ...TESTNET_FLAGS,
              ],
            );

            return closed.latestLedgerCloseTime;
          }),
          directCode: (contract) =>
            read(`read the instance of ${contract}`, InstanceEntry, [
              "ledger",
              "entry",
              "fetch",
              "contract-data",
              "--contract",
              contract,
              "--instance",
              "--output",
              "json",
              ...TESTNET_FLAGS,
            ]).pipe(
              Effect.map(({ entries: [entry] }) => {
                const executable =
                  entry.val.contract_data.val.contract_instance.executable;

                return Schema.is(DirectWasm)(executable)
                  ? executable.wasm
                  : null;
              }),
            ),
          factoryConfig: (factory) =>
            invoke(factory, FactoryConfigJson, ["config"]),
          resolverConfig: (resolver) =>
            invoke(resolver, ResolverConfigJson, ["config"]),
          marketAt: (factory, start) =>
            invoke(factory, Schema.NullOr(ContractId), [
              "market_at",
              "--start",
              String(start),
            ]),
          listing: (factory, market) =>
            invoke(factory, ListingJson, ["listing", "--market", market]),
          fixing: (resolver, at) =>
            lookup(
              `read the fixing at ${at}`,
              FixingJson,
              invocation(resolver, ["fixing", "--t", String(at)]),
              MISSING_FIXING,
            ).pipe(
              Effect.map((recorded) =>
                recorded === null
                  ? null
                  : {
                      redstone: checkOf(recorded.found.redstone),
                      chainlink: checkOf(recorded.found.chainlink),
                    },
              ),
            ),
          state: (market) =>
            invoke(market, StateJson, ["state"]).pipe(
              Effect.map(({ finality, ...supply }) => ({
                finality: finality === "Open" ? finality : finality.Final,
                supply,
              })),
            ),
          position: (market, owner) =>
            invoke(market, SharesJson, ["position", "--owner", owner]),
          isPoolFunded: (market) =>
            invoke(market, PoolJson, ["pool"]).pipe(
              Effect.map(Schema.is(FundedPool)),
            ),
          balance: (usdc, holder) =>
            invoke(usdc, Schema.BigIntFromString, ["balance", "--id", holder]),
          prepare: ({ contract, signer, call }) =>
            Effect.gen(function* () {
              const target = `${call[0]} on ${contract}`;

              const built = yield* run(`build ${target}`, [
                "contract",
                "invoke",
                "--id",
                contract,
                "--source-account",
                signer,
                "--build-only",
                ...TESTNET_FLAGS,
                "--",
                ...call,
              ]);

              const simulated = yield* simulate(
                `simulate ${target}`,
                signer,
                built,
              );

              const json = yield* run(
                `decode ${target}`,
                [
                  "xdr",
                  "decode",
                  "--type",
                  "TransactionEnvelope",
                  "--output",
                  "json",
                ],
                simulated,
              );

              return yield* decodeEnvelope(json);
            }),
          sign: (signer, envelope) =>
            Effect.gen(function* () {
              const unsigned = yield* run(
                "encode the transaction",
                ["xdr", "encode", "--type", "TransactionEnvelope"],
                JSON.stringify(envelope),
              );

              const xdr = yield* run(
                "sign the transaction",
                ["tx", "sign", "--sign-with-key", signer, ...TESTNET_FLAGS],
                unsigned,
              );

              const transaction = yield* run(
                "hash the transaction",
                ["tx", "hash", "--network-passphrase", TESTNET_PASSPHRASE],
                xdr,
              );

              return { transaction, xdr };
            }),
          submit: ({ transaction, xdr }) =>
            stellar.run(["tx", "send", ...TESTNET_FLAGS], xdr).pipe(
              Effect.asVoid,
              Effect.mapError(() => new SubmissionUnknown({ transaction })),
            ),
          status: (transaction) => {
            const operation = `read transaction ${transaction}`;

            return run(operation, [
              "tx",
              "fetch",
              "result",
              "--hash",
              transaction,
              "--output",
              "json",
              ...TESTNET_FLAGS,
            ]).pipe(
              Effect.flatMap((output) => {
                if (output === "") {
                  return Effect.succeed<TransactionStatus>("missing");
                }

                return decode(
                  operation,
                  TransactionResult,
                )(output).pipe(
                  Effect.map(({ result }): TransactionStatus =>
                    Schema.is(Succeeded)(result) ? "success" : "failed",
                  ),
                );
              }),
            );
          },
        });
      }),
    );
}

export const MISSING_FIXING = "Error(Contract, #204)";

const CONTRACT_ERROR = /Error\(Contract, #(\d+)\)/;

const DirectWasm = Schema.Struct({ wasm: Digest });

const InstanceEntry = Schema.Struct({
  entries: Schema.Tuple([
    Schema.Struct({
      val: Schema.Struct({
        contract_data: Schema.Struct({
          val: Schema.Struct({
            contract_instance: Schema.Struct({ executable: Schema.Json }),
          }),
        }),
      }),
    }),
  ]),
});

const FactoryConfigJson = Schema.Struct({
  provider: Schema.String,
  resolver: Schema.String,
  resolver_hash: Schema.String,
  market_hash: Schema.String,
  fee_bps: Schema.Int,
});

const ResolverConfigJson = Schema.Struct({
  factory: Schema.String,
  provider: Schema.String,
  length: Schema.Int,
});

const ListingJson = Schema.Struct({
  question: Schema.String,
  start: Schema.Int,
  cutoff: Schema.Int,
  resolver: Schema.String,
  provider: Schema.String,
  fee_bps: Schema.Int,
  rules_hash: Schema.String,
  amount: Schema.BigIntFromString,
});

const CheckJson = Schema.Union([
  Schema.Struct({ Read: Schema.Tuple([Verdict, Schema.Json]) }),
  Schema.Struct({ Unavailable: Schema.Int }),
]);

const FixingJson = Schema.Struct({ redstone: CheckJson, chainlink: CheckJson });

const checkOf = (check: typeof CheckJson.Type): Check =>
  "Read" in check ? check.Read[0] : "Unavailable";

const SharesJson = Schema.Struct({
  yes: Schema.BigIntFromString,
  no: Schema.BigIntFromString,
});

const StateJson = Schema.Struct({
  ...SharesJson.fields,
  finality: Schema.Union([
    Schema.Literal("Open"),
    Schema.Struct({ Final: Resolution }),
  ]),
});

const FundedPool = Schema.Struct({ Funded: Schema.Json });

const PoolJson = Schema.Union([Schema.Literals(["Empty", "Paid"]), FundedPool]);

const Succeeded = Schema.Struct({ tx_success: Schema.Json });

const TransactionResult = Schema.Struct({ result: Schema.Json });
