import {
  Address,
  Keypair,
  Networks,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Schema } from "effect";

const LEDGER_HEADER_BYTES = 324;
const LEDGER_CLOSE_META_BYTES = 412;
const TRANSACTION_META_BYTES = 8;

const EventFilter = Schema.Struct({
  topics: Schema.Tuple([Schema.Array(Schema.String)]),
  contractIds: Schema.optionalKey(Schema.Array(Schema.String)),
});

const Call = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.String,
    params: Schema.NullOr(
      Schema.Struct({
        keys: Schema.optionalKey(Schema.Array(Schema.String)),
        transaction: Schema.optionalKey(Schema.String),
        authMode: Schema.optionalKey(Schema.String),
        hash: Schema.optionalKey(Schema.String),
        startLedger: Schema.optionalKey(Schema.Int),
        filters: Schema.optionalKey(Schema.Array(EventFilter)),
      }),
    ),
  }),
);

const SHARED_TAG = "market_v1";

export interface Invocation {
  readonly contract: string;
  readonly method: string;
  readonly args: ReadonlyArray<xdr.ScVal>;
}

export interface FakeEvent {
  readonly contract: string;
  readonly ledger: number;
  readonly topics: ReadonlyArray<xdr.ScVal>;
  readonly value: xdr.ScVal;
}

export interface FakeRpc {
  sequence: number;
  closeTime: bigint;
  creationReads: number;
  readonly executables: Map<string, string>;
  readonly shared: Map<
    string,
    { readonly publisher: string; readonly code: string }
  >;
  readonly sequences: Map<string, bigint>;
  readonly creation: { readonly ledger: number; readonly envelope: string };
  readonly views: Map<string, xdr.ScVal>;
  record: (call: Invocation) => Array<xdr.SorobanAuthorizationEntry>;
  oldestCloseTime: bigint;
  simulated: () => Simulated;
  restored: (footprint: string) => Simulated;
  submit: () => Acknowledgement;
  readonly sent: Array<string>;
  readonly enforced: Array<string>;
  readonly landed: Map<string, Landed>;
  readonly history: Map<string, Landed>;
  readonly events: Array<FakeEvent>;
}

export interface Simulated {
  readonly error?: string;
  readonly transactionData?: string;
  readonly minResourceFee?: string;
  readonly restorePreamble?: {
    readonly transactionData: string;
    readonly minResourceFee: string;
  };
}

export interface Acknowledgement {
  readonly status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR";
  readonly errorResultXdr?: string;
}

export interface Landed {
  readonly status: "SUCCESS" | "FAILED";
  readonly envelope: string;
  readonly charged?: bigint;
  readonly returned?: xdr.ScVal;
}

export function fakeFetch(chain: FakeRpc) {
  return async (url: string | URL, init?: RequestInit) => {
    if (!init?.body || !String(url).includes("soroban")) {
      return horizon(chain, String(url));
    }

    const { method, params } = Schema.decodeUnknownSync(Call)(init.body);

    return Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: answer(chain, method, params),
    });
  };
}

function horizon(chain: FakeRpc, url: string) {
  const found = chain.history.get(url.split("/").at(-1) ?? "");

  return found
    ? Response.json({
        successful: found.status === "SUCCESS",
        ledger_attr: chain.sequence,
        envelope_xdr: found.envelope,
        ...(found.charged !== undefined && {
          fee_charged: String(found.charged),
        }),
      })
    : Response.json({ status: 404 }, { status: 404 });
}

function answer(
  chain: FakeRpc,
  method: string,
  params: (typeof Call.Type)["params"],
) {
  switch (method) {
    case "getNetwork":
      return { passphrase: Networks.TESTNET, protocolVersion: 30 };
    case "getLatestLedger":
      return {
        id: "00",
        sequence: chain.sequence,
        protocolVersion: "30",
        closeTime: String(chain.closeTime),
        headerXdr: zeros(LEDGER_HEADER_BYTES),
        metadataXdr: zeros(LEDGER_CLOSE_META_BYTES),
      };
    case "getTransaction":
      return transaction(chain, params?.hash ?? "");
    case "sendTransaction":
      chain.sent.push(params?.transaction ?? "");

      return {
        ...chain.submit(),
        hash: "00",
        latestLedger: chain.sequence,
        latestLedgerCloseTime: String(chain.closeTime),
      };
    case "getEvents":
      return { events: matchingEvents(chain, params) };
    case "getLedgerEntries":
      return {
        latestLedger: chain.sequence,
        entries: (params?.keys ?? []).map((key) => ledgerEntry(chain, key)),
      };
    default:
      if (params?.authMode === "enforce") {
        chain.enforced.push(params.transaction ?? "");

        return { latestLedger: chain.sequence, ...chain.simulated() };
      }

      if (params?.authMode === undefined) {
        const restoring = restoredFootprint(params?.transaction ?? "");

        if (restoring !== undefined) {
          return { latestLedger: chain.sequence, ...chain.restored(restoring) };
        }
      }

      return simulation(
        chain,
        params?.transaction ?? "",
        params?.authMode === "record",
      );
  }
}

const LEDGERS_PER_SCAN = 10_000;

function matchingEvents(chain: FakeRpc, params: (typeof Call.Type)["params"]) {
  const start = params?.startLedger ?? 0;

  return chain.events.flatMap(({ contract, ledger, topics, value }, index) => {
    const topic = topics.map((segment) => segment.toXdr("base64"));

    const isMatching =
      ledger >= start &&
      ledger < start + LEDGERS_PER_SCAN &&
      params?.filters?.some(
        (filter) =>
          filter.topics[0].join() === topic.join() &&
          (filter.contractIds?.includes(contract) ?? true),
      );

    return isMatching
      ? [
          {
            id: String(index),
            type: "contract",
            ledger,
            contractId: contract,
            topic,
            value: value.toXdr("base64"),
          },
        ]
      : [];
  });
}

function transaction(chain: FakeRpc, hash: string) {
  const retained = {
    latestLedger: chain.sequence,
    latestLedgerCloseTime: String(chain.closeTime),
    oldestLedgerCloseTime: String(chain.oldestCloseTime),
  };

  const found =
    hash === hashOf(chain.creation.envelope)
      ? creation(chain)
      : chain.landed.get(hash);

  if (!found) return { status: "NOT_FOUND", ...retained };

  return {
    ...retained,
    status: found.status,
    ledger: chain.creation.ledger,
    envelopeXdr: found.envelope,
    resultXdr: new xdr.TransactionResult({
      feeCharged: xdr.Int64(found.charged ?? 0n),
      result:
        found.status === "SUCCESS"
          ? xdr.TransactionResultResult.txSuccess([])
          : xdr.TransactionResultResult.txFailed([]),
      ext: xdr.TransactionResultExt.v0(),
    }).toXdr("base64"),
    resultMetaXdr: found.returned
      ? returning(found.returned)
      : zeros(TRANSACTION_META_BYTES),
  };
}

function returning(value: xdr.ScVal) {
  return xdr.TransactionMeta.v4(
    new xdr.TransactionMetaV4({
      ext: xdr.ExtensionPoint.v0(),
      txChangesBefore: [],
      operations: [],
      txChangesAfter: [],
      sorobanMeta: new xdr.SorobanTransactionMetaV2({
        ext: xdr.SorobanTransactionMetaExt.v0(),
        returnValue: value,
      }),
      events: [],
      diagnosticEvents: [],
    }),
  ).toXdr("base64");
}

function creation(chain: FakeRpc): Landed | undefined {
  if (chain.creationReads === 0) return undefined;

  chain.creationReads -= 1;

  return { status: "SUCCESS", envelope: chain.creation.envelope };
}

function restoredFootprint(envelope: string) {
  const built = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
  const body = built.toEnvelope();

  if (
    body.type !== "envelopeTypeTx" ||
    body.value.tx.ext.type !== "sorobanData" ||
    !("operations" in built) ||
    built.operations[0]?.type !== "restoreFootprint"
  ) {
    return undefined;
  }

  return body.value.tx.ext.value.toXdr("base64");
}

function hashOf(envelope: string) {
  return xdr.encodeBytes(
    TransactionBuilder.fromXdr(envelope, Networks.TESTNET).hash(),
    "hex",
  );
}

function ledgerEntry(chain: FakeRpc, key: string) {
  const ledgerKey = xdr.LedgerKey.fromXdr(key, "base64");

  if (ledgerKey.type === "account") {
    const payer = StrKey.encodeEd25519PublicKey(
      ledgerKey.account.accountId.ed25519.toBytes(),
    );

    return {
      key,
      xdr: accountEntry(payer, chain.sequences.get(payer) ?? 0n).toXdr(
        "base64",
      ),
    };
  }

  const contract =
    ledgerKey.type === "contractData"
      ? Address.fromScAddress(ledgerKey.contractData.contract).toString()
      : undefined;

  const running = chain.executables.get(contract ?? "");
  const shared = chain.shared.get(contract ?? "");

  if (contract !== undefined && shared !== undefined) {
    const reference = instanceEntry(
      contract,
      xdr.ContractExecutable.contractExecutableExternalRef(
        new xdr.ContractExecutableExternalRef({
          executableOwner: Address.fromString(shared.publisher).toScAddress(),
          tag: SHARED_TAG,
        }),
      ),
    );

    return { key, xdr: reference.toXdr("base64") };
  }

  if (
    ledgerKey.type === "contractData" &&
    ledgerKey.contractData.key.type === "scvExecutableTag"
  ) {
    const published = [...chain.shared.values()].find(
      ({ publisher }) => publisher === contract,
    );

    const reference = xdr.LedgerEntryData.contractData(
      new xdr.ContractDataEntry({
        ext: xdr.ExtensionPoint.v0(),
        contract: ledgerKey.contractData.contract,
        key: ledgerKey.contractData.key,
        durability: xdr.ContractDataDurability.persistent,
        val: xdr.ScVal.scvBytes(xdr.decodeBytes(published?.code ?? "", "hex")),
      }),
    );

    return { key, xdr: reference.toXdr("base64") };
  }

  return { key, xdr: entryData(contract, running).toXdr("base64") };
}

function accountEntry(payer: string, sequence: bigint) {
  return xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: Keypair.fromPublicKey(payer).xdrAccountId(),
      balance: xdr.Int64(100_000_000_000n),
      seqNum: xdr.Int64(sequence),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: "",
      thresholds: new Uint8Array([1, 0, 0, 0]),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
    }),
  );
}

function entryData(contract: string | undefined, running: string | undefined) {
  if (contract === undefined || running === undefined) {
    return xdr.LedgerEntryData.contractCode(
      new xdr.ContractCodeEntry({
        ext: xdr.ContractCodeEntryExt.v0(),
        hash: new Uint8Array(32),
        code: new Uint8Array(),
      }),
    );
  }

  return instanceEntry(
    contract,
    xdr.ContractExecutable.contractExecutableWasm(
      xdr.decodeBytes(running, "hex"),
    ),
  );
}

function instanceEntry(contract: string, executable: xdr.ContractExecutable) {
  return xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: Address.fromString(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({ executable, storage: null }),
      ),
    }),
  );
}

function simulation(chain: FakeRpc, envelope: string, recording: boolean) {
  const built = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
  const [operation] = "operations" in built ? built.operations : [];

  if (
    operation?.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeInvokeContract"
  ) {
    return { error: "not an invocation", latestLedger: chain.sequence };
  }

  const invoked = operation.func.invokeContract;

  const call = {
    contract: Address.fromScAddress(invoked.contractAddress).toString(),
    method: invoked.functionName.toString(),
    args: invoked.args,
  };

  const auth = recording ? chain.record(call) : [];

  const value = recording
    ? xdr.ScVal.scvVoid()
    : (chain.views.get(`${call.contract}.${call.method}`) ??
      chain.views.get(call.method));

  if (!value || (recording && auth.length === 0)) {
    return { error: "HostError", latestLedger: chain.sequence };
  }

  return {
    latestLedger: chain.sequence,
    minResourceFee: "0",
    transactionData: new SorobanDataBuilder().build().toXdr("base64"),
    results: [
      {
        auth: auth.map((entry) => entry.toXdr("base64")),
        xdr: value.toXdr("base64"),
      },
    ],
  };
}

function zeros(length: number) {
  return xdr.encodeBytes(new Uint8Array(length), "base64");
}
