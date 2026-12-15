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

export type Opening = "missing" | "divergent" | "listable";

export type TransactionStatus = "success" | "failed" | "missing";

export interface SignedListing {
  readonly transaction: string;
  readonly xdr: string;
}

export interface ListingCall {
  readonly factory: ContractId;
  readonly signer: string;
  readonly start: number;
  readonly amount: bigint;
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
    opening(
      resolver: ContractId,
      start: number,
    ): Effect.Effect<Opening, ChainUnavailable>;
    balance(
      usdc: ContractId,
      holder: string,
    ): Effect.Effect<bigint, ChainUnavailable>;
    prepare(
      call: ListingCall,
    ): Effect.Effect<Envelope, ChainUnavailable | EnvelopeRejected>;
    sign(
      signer: string,
      envelope: Schema.Json,
    ): Effect.Effect<SignedListing, ChainUnavailable>;
    submit(listing: SignedListing): Effect.Effect<void, SubmissionUnknown>;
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
          opening: (resolver, start) =>
            lookup(
              `read the opening at ${start}`,
              FixingJson,
              invocation(resolver, ["fixing", "--t", String(start)]),
              MISSING_FIXING,
            ).pipe(
              Effect.map((recorded): Opening => {
                if (recorded === null) return "missing";

                return [recorded.found.redstone, recorded.found.chainlink].some(
                  isDivergent,
                )
                  ? "divergent"
                  : "listable";
              }),
            ),
          balance: (usdc, holder) =>
            invoke(usdc, Schema.BigIntFromString, ["balance", "--id", holder]),
          prepare: (call) =>
            Effect.gen(function* () {
              const built = yield* run("build the listing", [
                "contract",
                "invoke",
                "--id",
                call.factory,
                "--source-account",
                call.signer,
                "--build-only",
                ...TESTNET_FLAGS,
                "--",
                "list_round",
                "--start",
                String(call.start),
                "--amount",
                String(call.amount),
              ]);

              const simulated = yield* run(
                "simulate the listing",
                [
                  "tx",
                  "simulate",
                  "--source-account",
                  call.signer,
                  ...TESTNET_FLAGS,
                ],
                built,
              );

              const json = yield* run(
                "decode the listing",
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
                "encode the listing",
                ["xdr", "encode", "--type", "TransactionEnvelope"],
                JSON.stringify(envelope),
              );

              const xdr = yield* run(
                "sign the listing",
                ["tx", "sign", "--sign-with-key", signer, ...TESTNET_FLAGS],
                unsigned,
              );

              const transaction = yield* run(
                "hash the listing",
                ["tx", "hash", "--network-passphrase", TESTNET_PASSPHRASE],
                xdr,
              );

              return { transaction, xdr };
            }),
          submit: (listing) =>
            stellar.run(["tx", "send", ...TESTNET_FLAGS], listing.xdr).pipe(
              Effect.asVoid,
              Effect.mapError(
                () =>
                  new SubmissionUnknown({ transaction: listing.transaction }),
              ),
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

const Check = Schema.Union([
  Schema.Struct({ Read: Schema.Tuple([Schema.String, Schema.Json]) }),
  Schema.Struct({ Unavailable: Schema.Int }),
]);

const FixingJson = Schema.Struct({ redstone: Check, chainlink: Check });

const isDivergent = (check: typeof Check.Type) =>
  "Read" in check && check.Read[0] === "Divergent";

const Succeeded = Schema.Struct({ tx_success: Schema.Json });

const TransactionResult = Schema.Struct({ result: Schema.Json });
