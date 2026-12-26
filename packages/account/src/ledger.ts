import {
  Account,
  Address,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  NotFoundError,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { LedgerUnavailable } from "./errors.ts";

export const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";

const Network = Schema.Struct({
  passphrase: Schema.String,
  protocolVersion: Schema.Int,
});

const LatestLedger = Schema.Struct({
  sequence: Schema.Int,
  closeTime: Schema.BigIntFromString,
});

const CloseTime = Schema.BigIntFromString.check(Schema.isGreaterThanBigInt(0n));

const RetainedHistory = {
  latestLedger: Schema.Int,
  latestLedgerCloseTime: CloseTime,
  oldestLedgerCloseTime: CloseTime,
};

const ReadLedger = Schema.Struct({ latestLedger: Schema.Int });

const ResourceFees = Schema.Array(
  Schema.BigInt.check(Schema.isGreaterThanBigInt(0n)),
);

const MinimumFees = Schema.Array(
  Schema.BigIntFromString.check(Schema.isGreaterThanBigInt(0n)),
);

const RpcTransaction = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("NOT_FOUND"),
    ...RetainedHistory,
  }),
  Schema.Struct({
    status: Schema.Literals(["SUCCESS", "FAILED"]),
    ledger: Schema.Int,
    envelope: Schema.String,
    charged: Schema.BigInt,
    returned: Schema.UndefinedOr(Schema.String),
    ...RetainedHistory,
  }),
]);

const SendAnswer = Schema.Struct({
  status: Schema.Literals(["PENDING", "DUPLICATE", "TRY_AGAIN_LATER", "ERROR"]),
  code: Schema.UndefinedOr(Schema.String),
});

const HistoryTransaction = Schema.Struct({
  successful: Schema.Boolean,
  ledger_attr: Schema.Int,
  envelope_xdr: Schema.String,
});

const EVENTS_PER_READ = 1_000;

const FeeCharged = Schema.BigIntFromString;

export interface LedgerTransaction {
  readonly successful: boolean;
  readonly ledger: number;
  readonly envelope: string;
  readonly charged: Option.Option<bigint>;
  readonly returned?: xdr.ScVal;
}

export interface EventFilter {
  readonly topics: ReadonlyArray<xdr.ScVal>;
  readonly contract?: string;
}

export interface LedgerEvent {
  readonly contract: string;
  readonly ledger: number;
  readonly value: xdr.ScVal;
}

export interface PayerSequence {
  readonly sequence: bigint;
  readonly ledger: number;
}

export interface LedgerLookup {
  readonly found: Option.Option<LedgerTransaction>;
  readonly latestLedger: number;
  readonly latestCloseTime: bigint;
  readonly oldestCloseTime: bigint;
}

export class Ledger extends Context.Service<
  Ledger,
  {
    readonly network: Effect.Effect<typeof Network.Type, LedgerUnavailable>;
    readonly latest: Effect.Effect<typeof LatestLedger.Type, LedgerUnavailable>;
    exists(key: xdr.LedgerKey): Effect.Effect<boolean, LedgerUnavailable>;
    executableHash(
      contract: string,
    ): Effect.Effect<Option.Option<string>, LedgerUnavailable>;
    sharedCodeHash(
      contract: string,
      publisher: string,
    ): Effect.Effect<Option.Option<string>, LedgerUnavailable>;
    payerSequence(
      payer: string,
    ): Effect.Effect<Option.Option<PayerSequence>, LedgerUnavailable>;
    read(
      source: string,
      contract: string,
      method: string,
      args: Array<xdr.ScVal>,
    ): Effect.Effect<Option.Option<xdr.ScVal>, LedgerUnavailable>;
    record(
      source: string,
      contract: string,
      method: string,
      args: Array<xdr.ScVal>,
    ): Effect.Effect<
      Option.Option<ReadonlyArray<xdr.SorobanAuthorizationEntry>>,
      LedgerUnavailable
    >;
    enforce(
      transaction: Transaction,
    ): Effect.Effect<rpc.Api.SimulateTransactionResponse, LedgerUnavailable>;
    simulateRestore(
      transaction: Transaction,
    ): Effect.Effect<rpc.Api.SimulateTransactionResponse, LedgerUnavailable>;
    send(
      transaction: Transaction,
    ): Effect.Effect<typeof SendAnswer.Type, LedgerUnavailable>;
    rpcTransaction(
      hash: string,
    ): Effect.Effect<LedgerLookup, LedgerUnavailable>;
    historyTransaction(
      hash: string,
    ): Effect.Effect<Option.Option<LedgerTransaction>, LedgerUnavailable>;
    events(
      filter: EventFilter,
      startLedger: number,
    ): Effect.Effect<ReadonlyArray<LedgerEvent>, LedgerUnavailable>;
  }
>()("@delfos/account/Ledger") {
  static readonly testnet = Layer.sync(Ledger, () => {
    const server = new rpc.Server(RPC_URL);
    const horizon = new Horizon.Server(HORIZON_URL);

    const lookup = (key: xdr.LedgerKey) =>
      ask("getLedgerEntries", () => server.getLedgerEntries(key));

    const entry = (key: xdr.LedgerKey) =>
      lookup(key).pipe(
        Effect.map(({ entries }) => Option.fromNullishOr(entries[0])),
      );

    const simulate = (
      source: string,
      contract: string,
      method: string,
      args: Array<xdr.ScVal>,
      authMode?: rpc.Api.SimulationAuthMode,
    ) =>
      ask("simulateTransaction", () =>
        server.simulateTransaction(
          new TransactionBuilder(new Account(source, "0"), {
            fee: BASE_FEE,
            networkPassphrase: Networks.TESTNET,
          })
            .addOperation(
              Operation.invokeContractFunction({
                contract,
                function: method,
                args,
              }),
            )
            .setTimeout(30)
            .build(),
          undefined,
          authMode,
        ),
      ).pipe(
        Effect.map((response) =>
          rpc.Api.isSimulationSuccess(response)
            ? Option.fromNullishOr(response.result)
            : Option.none(),
        ),
      );

    return Ledger.of({
      network: ask("getNetwork", () => server.getNetwork()).pipe(
        Effect.flatMap(decode("getNetwork", Network)),
      ),
      latest: ask("getLatestLedger", () => server.getLatestLedger()).pipe(
        Effect.flatMap(decode("getLatestLedger", LatestLedger)),
      ),
      exists: (key) => entry(key).pipe(Effect.map(Option.isSome)),
      executableHash: (contract) =>
        entry(instanceKey(contract)).pipe(
          Effect.map(Option.flatMap(({ val }) => wasmHashOf(val))),
        ),
      sharedCodeHash: (contract, publisher) =>
        entry(instanceKey(contract)).pipe(
          Effect.map(
            Option.flatMap(({ val }) => sharedCodeKey(val, publisher)),
          ),
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeedNone,
              onSome: entry,
            }),
          ),
          Effect.map(Option.flatMap(({ val }) => sharedHashOf(val))),
        ),
      payerSequence: (payer) =>
        lookup(accountKey(payer)).pipe(
          Effect.flatMap((response) =>
            decode(
              "getLedgerEntries",
              ReadLedger,
            )(response).pipe(
              Effect.map(({ latestLedger }) =>
                Option.fromNullishOr(response.entries[0]).pipe(
                  Option.flatMap(({ val }) =>
                    val.type === "account"
                      ? Option.some({
                          sequence: val.account.seqNum,
                          ledger: latestLedger,
                        })
                      : Option.none(),
                  ),
                ),
              ),
            ),
          ),
        ),
      read: (source, contract, method, args) =>
        simulate(source, contract, method, args).pipe(
          Effect.map(Option.map(({ retval }) => retval)),
        ),
      record: (source, contract, method, args) =>
        simulate(source, contract, method, args, "record").pipe(
          Effect.map(Option.map(({ auth }) => auth)),
        ),
      enforce: (transaction) =>
        simulated(() =>
          server.simulateTransaction(transaction, undefined, "enforce"),
        ),
      simulateRestore: (transaction) =>
        simulated(() => server.simulateTransaction(transaction)),
      send: (transaction) =>
        ask("sendTransaction", () => server.sendTransaction(transaction)).pipe(
          Effect.flatMap(({ status, errorResult }) =>
            decode(
              "sendTransaction",
              SendAnswer,
            )({ status, code: errorResult?.result.type }),
          ),
        ),
      rpcTransaction: (hash) =>
        ask("getTransaction", () => server.getTransaction(hash)).pipe(
          Effect.flatMap((response) =>
            decode(
              "getTransaction",
              RpcTransaction,
            )({
              status: response.status,
              latestLedger: response.latestLedger,
              latestLedgerCloseTime: response.latestLedgerCloseTime,
              oldestLedgerCloseTime: response.oldestLedgerCloseTime,
              ...(response.status !==
                rpc.Api.GetTransactionStatus.NOT_FOUND && {
                ledger: response.ledger,
                envelope: response.envelopeXdr.toXdr("base64"),
                charged: response.resultXdr.feeCharged,
                returned:
                  response.status === rpc.Api.GetTransactionStatus.SUCCESS
                    ? response.returnValue?.toXdr("base64")
                    : undefined,
              }),
            }),
          ),
          Effect.map((response) => ({
            latestLedger: response.latestLedger,
            latestCloseTime: response.latestLedgerCloseTime,
            oldestCloseTime: response.oldestLedgerCloseTime,
            found:
              response.status === "NOT_FOUND"
                ? Option.none()
                : Option.some({
                    successful: response.status === "SUCCESS",
                    ledger: response.ledger,
                    envelope: response.envelope,
                    charged: Option.some(response.charged),
                    ...(response.returned && {
                      returned: xdr.ScVal.fromXdr(response.returned, "base64"),
                    }),
                  }),
          })),
        ),
      events: ({ topics, contract }, startLedger) =>
        ask("getEvents", () =>
          server.getEvents({
            startLedger,
            filters: [
              {
                type: "contract",
                topics: [topics.map((topic) => topic.toXdr("base64"))],
                ...(contract !== undefined && { contractIds: [contract] }),
              },
            ],
            limit: EVENTS_PER_READ,
          }),
        ).pipe(
          Effect.map(({ events }) =>
            events.flatMap(({ contractId, ledger, value }) =>
              contractId
                ? [{ contract: contractId.contractId(), ledger, value }]
                : [],
            ),
          ),
        ),
      historyTransaction: (hash) =>
        ask("Horizon transaction", () =>
          horizon
            .transactions()
            .transaction(hash)
            .call()
            .then(Option.some, (cause) =>
              cause instanceof NotFoundError
                ? Option.none()
                : Promise.reject(cause),
            ),
        ).pipe(
          Effect.flatMap((response) =>
            Effect.transposeOption(
              Option.map(response, (found) =>
                decode(
                  "Horizon transaction",
                  HistoryTransaction,
                )(found).pipe(
                  Effect.map((record) => ({
                    successful: record.successful,
                    ledger: record.ledger_attr,
                    envelope: record.envelope_xdr,
                    charged: Schema.decodeUnknownOption(FeeCharged)(
                      found.fee_charged,
                    ),
                  })),
                ),
              ),
            ),
          ),
        ),
    });
  });
}

function simulated(run: () => Promise<rpc.Api.SimulateTransactionResponse>) {
  return ask("simulateTransaction", run).pipe(
    Effect.tap((simulation) =>
      Effect.all([
        decode("simulateTransaction", ResourceFees)(footprintFees(simulation)),
        decode("simulateTransaction", MinimumFees)(minimumFees(simulation)),
      ]),
    ),
  );
}

function minimumFees(simulation: rpc.Api.SimulateTransactionResponse) {
  if (rpc.Api.isSimulationError(simulation)) return [];

  return rpc.Api.isSimulationRestore(simulation)
    ? [simulation.minResourceFee, simulation.restorePreamble.minResourceFee]
    : [simulation.minResourceFee];
}

function footprintFees(simulation: rpc.Api.SimulateTransactionResponse) {
  if (rpc.Api.isSimulationError(simulation)) return [];

  const footprints = rpc.Api.isSimulationRestore(simulation)
    ? [simulation.transactionData, simulation.restorePreamble.transactionData]
    : [simulation.transactionData];

  return footprints.map((footprint) => footprint.build().resourceFee);
}

function ask<A>(request: string, run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: () => new LedgerUnavailable({ request }),
  });
}

function decode<S extends Schema.Top>(request: string, schema: S) {
  return <Input>(input: Input) =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError(() => new LedgerUnavailable({ request })),
    );
}

export function accountKey(address: string) {
  return xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({
      accountId: Keypair.fromPublicKey(address).xdrAccountId(),
    }),
  );
}

export function instanceKey(contract: string) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function executableOf(entry: xdr.LedgerEntryData) {
  return entry.type === "contractData" &&
    entry.contractData.val.type === "scvContractInstance"
    ? Option.some(entry.contractData.val.instance.executable)
    : Option.none();
}

function wasmHashOf(entry: xdr.LedgerEntryData) {
  return executableOf(entry).pipe(
    Option.flatMap((executable) =>
      executable.type === "contractExecutableWasm"
        ? Option.some(xdr.encodeBytes(executable.wasmHash.toBytes(), "hex"))
        : Option.none(),
    ),
  );
}

function sharedCodeKey(entry: xdr.LedgerEntryData, publisher: string) {
  return executableOf(entry).pipe(
    Option.flatMap((executable) => {
      if (executable.type !== "contractExecutableExternalRef") {
        return Option.none();
      }

      const { executableOwner, tag } = executable.externalRef;

      return Address.fromScAddress(executableOwner).toString() === publisher
        ? Option.some(
            xdr.LedgerKey.contractData(
              new xdr.LedgerKeyContractData({
                contract: executableOwner,
                key: xdr.ScVal.scvExecutableTag(tag),
                durability: xdr.ContractDataDurability.persistent,
              }),
            ),
          )
        : Option.none();
    }),
  );
}

function sharedHashOf(entry: xdr.LedgerEntryData) {
  return entry.type === "contractData" &&
    entry.contractData.val.type === "scvBytes"
    ? Option.some(
        xdr.encodeBytes(entry.contractData.val.bytes.toBytes(), "hex"),
      )
    : Option.none();
}
