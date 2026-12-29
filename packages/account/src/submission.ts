import {
  Account,
  Address,
  FeeBumpTransaction,
  hash,
  Networks,
  Operation,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  Context,
  Data,
  Effect,
  Fiber,
  Layer,
  Match,
  Option,
  Schema,
} from "effect";

import { verifyCreation } from "./creation.ts";
import { CreationClaim } from "./credential.ts";
import { SubmissionRejected } from "./errors.ts";
import { Ledger, type LedgerTransaction } from "./ledger.ts";
import { type AccountRelease, verifyRelease } from "./release.ts";
import {
  FEE_CEILINGS,
  operationOf,
  type OwnerAuthorization,
  type RequestOf,
  type SponsoredOperation,
  SubmissionConfig,
  SubmissionRequest,
  TEST_CREDIT,
} from "./sponsored-operation.ts";
import {
  isUnsignedOwnerTrade,
  tradeArgs,
  USDC_SAC,
  verifyMarket,
} from "./trade.ts";

const TRANSACTION_SECONDS = 30n;

const RPC_LEDGER_LAG = 2;

export interface UnsignedTransaction {
  readonly _tag: "Operation" | "Restore";
  readonly transaction: string;
  readonly payer: string;
  readonly fee: bigint;
  readonly validUntil: bigint;
}

export interface SubmissionIdentity {
  readonly payer: string;
  readonly account: string;
  readonly nonce: Option.Option<bigint>;
  readonly intentHash: string;
}

export interface ApprovedTransaction extends UnsignedTransaction {
  readonly hash: string;
}

export type NetworkCharge = Data.TaggedEnum<{
  Charged: { readonly stroops: bigint };
  Missing: {};
  Inconsistent: { readonly stroops: bigint };
}>;

export const NetworkCharge = Data.taggedEnum<NetworkCharge>();

interface Settlement {
  readonly hash: string;
  readonly ledger: number;
  readonly charge: NetworkCharge;
}

export type SubmissionStatus = Data.TaggedEnum<{
  Succeeded: Settlement;
  Failed: Settlement;
  Pending: { readonly hash: string };
  Duplicate: { readonly hash: string };
  Uncertain: { readonly hash: string; readonly rejection?: string };
  Expired: { readonly hash: string };
}>;

export const SubmissionStatus = Data.taggedEnum<SubmissionStatus>();

export class Submission extends Context.Service<Submission>()(
  "@delfos/account/Submission",
  {
    make: Effect.fn("makeSubmission")(function* (
      submitted: typeof SubmissionConfig.Encoded,
    ) {
      const config = yield* Schema.decodeEffect(SubmissionConfig)(submitted);
      const ledger = yield* Ledger;

      const provided = Effect.provideService(Ledger, ledger);

      return {
        identify: (submitted: typeof SubmissionRequest.Encoded) =>
          identify(config, submitted),
        hasLapsed: (submitted: typeof SubmissionRequest.Encoded) =>
          hasLapsed(config, submitted).pipe(provided),
        assemble: (
          submitted: typeof SubmissionRequest.Encoded,
          sequence: bigint,
        ) => assemble(config, submitted, sequence).pipe(provided),
        approve: (
          submitted: typeof SubmissionRequest.Encoded,
          sequence: bigint,
          proposal: UnsignedTransaction,
        ) => approve(config, submitted, sequence, proposal),
        send: (envelope: string) => send(config, envelope).pipe(provided),
        reconcile: (envelope: string) =>
          submittable(config, envelope).pipe(
            Effect.flatMap(reconcile),
            provided,
          ),
      };
    }),
  },
) {
  static readonly layer = (config: typeof SubmissionConfig.Encoded) =>
    Layer.effect(Submission, Submission.make(config));
}

const identify = Effect.fn("identify")(function* (
  config: SubmissionConfig,
  submitted: typeof SubmissionRequest.Encoded,
) {
  const request = yield* Schema.decodeEffect(SubmissionRequest)(submitted);

  const { payer, account, operation, authorization } = yield* operationOf(
    config,
    request,
  );

  return {
    payer,
    account,
    nonce: Option.map(authorization, ({ nonce }) => nonce),
    intentHash: xdr.encodeBytes(hash(operation.toXdr()), "hex"),
  } satisfies SubmissionIdentity;
});

const hasLapsed = Effect.fn("hasLapsed")(function* (
  config: SubmissionConfig,
  submitted: typeof SubmissionRequest.Encoded,
) {
  const request = yield* Schema.decodeEffect(SubmissionRequest)(submitted);
  const { authorization } = yield* operationOf(config, request);
  const ledger = yield* Ledger;
  const { sequence } = yield* ledger.latest;

  return Option.exists(
    authorization,
    ({ lastLedger }) => lastLedger <= sequence,
  );
});

const assemble = Effect.fn("assemble")(function* (
  config: SubmissionConfig,
  submitted: typeof SubmissionRequest.Encoded,
  sequence: bigint,
) {
  const request = yield* Schema.decodeEffect(SubmissionRequest)(submitted);
  const sponsored = yield* operationOf(config, request);

  yield* verifyOnLedger(config, request, sponsored);

  const ledger = yield* Ledger;
  const owner = Option.getOrUndefined(sponsored.authorization);

  const requireCurrent = Effect.gen(function* () {
    const latest = yield* ledger.latest;

    if (owner) yield* requireLive(owner, latest);

    return latest.closeTime;
  });

  const lifetime = (openedAt: bigint) => ({
    minTime: openedAt,
    maxTime: earliest(openedAt + TRANSACTION_SECONDS, owner?.deadline),
    lastLedger: owner?.lastLedger,
  });

  const transaction = (
    bounds: Bounds,
    operation: xdr.Operation,
    sorobanData?: xdr.SorobanTransactionData,
  ) =>
    compose(
      sponsored.payer,
      sequence,
      config.inclusionFee,
      bounds,
      operation,
      sorobanData,
    );

  const simulation = yield* ledger.enforce(
    transaction(lifetime(yield* requireCurrent), sponsored.operation),
  );

  if (!rpc.Api.isSimulationSuccess(simulation)) {
    return yield* new SubmissionRejected({ reason: "simulation" });
  }

  const checkedAt = yield* requireCurrent;

  if (rpc.Api.isSimulationRestore(simulation)) {
    const archived = new SorobanDataBuilder(
      simulation.restorePreamble.transactionData.build(),
    )
      .setResourceFee(0)
      .build();

    const restore = transaction(
      { minTime: checkedAt, maxTime: checkedAt + TRANSACTION_SECONDS },
      Operation.restoreFootprint({}),
      archived,
    );

    const priced = yield* ledger.simulateRestore(restore);

    if (
      !rpc.Api.isSimulationSuccess(priced) ||
      rpc.Api.isSimulationRestore(priced) ||
      footprintOf(priced.transactionData.build()) !== footprintOf(archived)
    ) {
      return yield* new SubmissionRejected({ reason: "simulation" });
    }

    return yield* proposal("Restore", restore, priced, FEE_CEILINGS.Restore);
  }

  return yield* proposal(
    "Operation",
    transaction(lifetime(checkedAt), sponsored.operation),
    simulation,
    FEE_CEILINGS[request._tag],
  );
});

function proposal(
  tag: UnsignedTransaction["_tag"],
  unpriced: Transaction,
  simulation: rpc.Api.SimulateTransactionSuccessResponse,
  ceiling: bigint,
) {
  const { resourceFee } = simulation.transactionData.build();

  return resourceFee >= BigInt(simulation.minResourceFee) &&
    BigInt(unpriced.fee) + resourceFee <= ceiling
    ? Effect.sync(() =>
        unsigned(tag, rpc.assembleTransaction(unpriced, simulation).build()),
      )
    : Effect.fail(new SubmissionRejected({ reason: "fee" }));
}

const approve = Effect.fn("approve")(function* (
  config: SubmissionConfig,
  submitted: typeof SubmissionRequest.Encoded,
  sequence: bigint,
  proposal: UnsignedTransaction,
) {
  const request = yield* Schema.decodeEffect(SubmissionRequest)(submitted);
  const sponsored = yield* operationOf(config, request);
  const transaction = yield* submittable(config, proposal.transaction);
  const resources = sorobanDataOf(transaction);
  const rejected = new SubmissionRejected({ reason: "envelope" });

  if (!resources) return yield* rejected;

  const operation = Match.value(proposal).pipe(
    Match.tagsExhaustive({
      Operation: () => ({
        call: sponsored.operation,
        owner: Option.getOrUndefined(sponsored.authorization),
        ceiling: FEE_CEILINGS[request._tag],
      }),
      Restore: () => ({
        call: Operation.restoreFootprint({}),
        owner: undefined,
        ceiling: FEE_CEILINGS.Restore,
      }),
    }),
  );

  const minTime = timeBound(transaction, "minTime");
  const maxTime = timeBound(transaction, "maxTime");

  const expected = yield* Effect.try({
    try: () =>
      compose(
        sponsored.payer,
        sequence,
        config.inclusionFee,
        { minTime, maxTime, lastLedger: operation.owner?.lastLedger },
        operation.call,
        resources,
      ),
    catch: () => rejected,
  });

  const latestEnd = earliest(
    minTime + TRANSACTION_SECONDS,
    operation.owner?.deadline,
  );

  if (
    expected.toXdr() !== transaction.toXdr() ||
    maxTime <= minTime ||
    maxTime > latestEnd
  ) {
    return yield* rejected;
  }

  if (BigInt(expected.fee) > operation.ceiling) {
    return yield* new SubmissionRejected({ reason: "fee" });
  }

  return {
    ...unsigned(proposal._tag, expected),
    hash: hashOf(expected),
  } satisfies ApprovedTransaction;
});

const verifyOnLedger = Effect.fn("verifyOnLedger")(function* (
  config: SubmissionConfig,
  request: SubmissionRequest,
  sponsored: SponsoredOperation,
) {
  return yield* Match.value(request).pipe(
    Match.tagsExhaustive({
      AccountCreation: () => verifyVacancy(config, sponsored),
      Trade: (trade) => verifyTrade(config, trade, sponsored),
      Withdrawal: ({ creation }) => verifyOwner(config.release, creation),
      TreasuryPayment: ({ creation }) =>
        Effect.andThen(
          verifyOwner(config.release, creation),
          verifyInventory(config),
        ),
    }),
  );
});

const verifyVacancy = Effect.fn("verifyVacancy")(function* (
  { release }: SubmissionConfig,
  { account }: SponsoredOperation,
) {
  yield* verifyRelease(release);

  const ledger = yield* Ledger;

  if (Option.isSome(yield* ledger.executableHash(account))) {
    return yield* new SubmissionRejected({ reason: "exists" });
  }
});

const verifyTrade = Effect.fn("verifyTrade")(function* (
  { release }: SubmissionConfig,
  { creation, intent }: RequestOf<"Trade">,
  { account }: SponsoredOperation,
) {
  const ledger = yield* Ledger;

  const checkingMarket = yield* Effect.forkScoped(
    verifyMarket(release, intent.market),
  );

  const recording = yield* Effect.forkScoped(
    ledger.record(
      release.sponsor,
      intent.market,
      intent.action,
      tradeArgs(account, intent),
    ),
  );

  yield* verifyOwner(release, creation);

  const cutoff = yield* Fiber.join(checkingMarket);

  if (intent.expiresAt > cutoff) {
    return yield* new SubmissionRejected({ reason: "quote" });
  }

  const recorded = yield* Fiber.join(recording);

  if (Option.isNone(recorded)) {
    return yield* new SubmissionRejected({ reason: "simulation" });
  }

  if (!isUnsignedOwnerTrade(recorded.value, account, intent)) {
    return yield* new SubmissionRejected({ reason: "authorization" });
  }
}, Effect.scoped);

const verifyInventory = Effect.fn("verifyInventory")(function* ({
  treasury,
}: SubmissionConfig) {
  const ledger = yield* Ledger;

  const balance = yield* ledger.read(treasury, USDC_SAC, "balance", [
    Address.fromString(treasury).toScVal(),
  ]);

  const held = Option.flatMap(balance, (value) =>
    Schema.decodeUnknownOption(Schema.BigInt)(scValToNative(value)),
  );

  if (!Option.exists(held, (amount) => amount >= TEST_CREDIT)) {
    return yield* new SubmissionRejected({ reason: "inventory" });
  }
});

const verifyOwner = Effect.fn("verifyOwner")(function* (
  release: AccountRelease,
  creation: CreationClaim,
) {
  const claim = yield* Schema.encodeEffect(CreationClaim)(creation);

  return yield* verifyCreation(release, claim);
});

function requireLive(
  { deadline, lastLedger, signatureLedgers }: OwnerAuthorization,
  latest: { readonly sequence: number; readonly closeTime: bigint },
) {
  if (deadline !== undefined && latest.closeTime >= deadline) {
    return Effect.fail(new SubmissionRejected({ reason: "quote" }));
  }

  return lastLedger > latest.sequence &&
    lastLedger <= latest.sequence + signatureLedgers + RPC_LEDGER_LAG
    ? Effect.void
    : Effect.fail(new SubmissionRejected({ reason: "authorization" }));
}

const send = Effect.fn("send")(function* (
  config: SubmissionConfig,
  envelope: string,
) {
  const transaction = yield* submittable(config, envelope);

  if (BigInt(transaction.fee) > ceilingOf(config, transaction)) {
    return yield* new SubmissionRejected({ reason: "fee" });
  }

  const ledger = yield* Ledger;
  const { closeTime } = yield* ledger.latest;

  if (closeTime > timeBound(transaction, "maxTime")) {
    return yield* reconcile(transaction);
  }

  const answer = yield* Effect.option(ledger.send(transaction));
  const hash = hashOf(transaction);

  if (Option.isSome(answer) && answer.value.status === "PENDING") {
    return SubmissionStatus.Pending({ hash });
  }

  const known = yield* reconcile(transaction).pipe(
    Effect.catchTag("LedgerUnavailable", () =>
      Effect.succeed(SubmissionStatus.Uncertain({ hash })),
    ),
  );

  if (
    SubmissionStatus.$is("Succeeded")(known) ||
    SubmissionStatus.$is("Failed")(known)
  ) {
    return known;
  }

  if (SubmissionStatus.$is("Expired")(known)) return known;

  if (Option.isNone(answer)) return SubmissionStatus.Uncertain({ hash });

  const { status, code } = answer.value;

  if (status === "DUPLICATE") return SubmissionStatus.Duplicate({ hash });

  return SubmissionStatus.Uncertain({
    hash,
    ...(code !== undefined && { rejection: code }),
  });
});

const reconcile = Effect.fn("reconcile")(function* (transaction: Transaction) {
  const ledger = yield* Ledger;
  const hash = hashOf(transaction);

  const { found, latestLedger, latestCloseTime, oldestCloseTime } =
    yield* ledger.rpcTransaction(hash);

  if (Option.isSome(found)) return settlementOf(transaction, hash, found.value);

  if (latestCloseTime <= timeBound(transaction, "maxTime")) {
    return SubmissionStatus.Pending({ hash });
  }

  if (oldestCloseTime <= timeBound(transaction, "minTime")) {
    return SubmissionStatus.Expired({ hash });
  }

  const recorded = yield* ledger.historyTransaction(hash);

  if (Option.isSome(recorded))
    return settlementOf(transaction, hash, recorded.value);

  const payer = yield* ledger.payerSequence(transaction.source);

  return Option.exists(
    payer,
    ({ sequence, ledger: readAt }) =>
      readAt >= latestLedger && sequence < BigInt(transaction.sequence),
  )
    ? SubmissionStatus.Expired({ hash })
    : SubmissionStatus.Uncertain({ hash });
});

function ceilingOf({ treasury }: SubmissionConfig, transaction: Transaction) {
  const [operation, ...others] = transaction.operations;

  if (others.length > 0) return 0n;

  if (operation?.type === "restoreFootprint") return FEE_CEILINGS.Restore;

  if (operation?.type !== "invokeHostFunction") return 0n;

  if (transaction.source === treasury) return FEE_CEILINGS.TreasuryPayment;

  const { func } = operation;

  if (func.type === "hostFunctionTypeCreateContractV2")
    return FEE_CEILINGS.AccountCreation;

  return func.type === "hostFunctionTypeInvokeContract" &&
    Address.fromScAddress(func.invokeContract.contractAddress).toString() ===
      USDC_SAC
    ? FEE_CEILINGS.Withdrawal
    : FEE_CEILINGS.Trade;
}

const submittable = Effect.fn("submittable")(function* (
  { release, treasury }: SubmissionConfig,
  envelope: string,
) {
  const rejected = new SubmissionRejected({ reason: "envelope" });

  const transaction = yield* Effect.try({
    try: () => TransactionBuilder.fromXdr(envelope, Networks.TESTNET),
    catch: () => rejected,
  });

  if (
    transaction instanceof FeeBumpTransaction ||
    ![release.sponsor, treasury].some(
      (payer) => payer === transaction.source,
    ) ||
    timeBound(transaction, "minTime") === 0n ||
    timeBound(transaction, "maxTime") === 0n
  ) {
    return yield* rejected;
  }

  return transaction;
});

interface Bounds {
  readonly minTime: bigint;
  readonly maxTime: bigint;
  readonly lastLedger?: number | undefined;
}

function compose(
  payer: string,
  sequence: bigint,
  inclusionFee: bigint,
  bounds: Bounds,
  operation: xdr.Operation,
  sorobanData?: xdr.SorobanTransactionData,
) {
  const builder = new TransactionBuilder(
    new Account(payer, String(sequence - 1n)),
    {
      fee: String(inclusionFee),
      networkPassphrase: Networks.TESTNET,
      timebounds: {
        minTime: Number(bounds.minTime),
        maxTime: Number(bounds.maxTime),
      },
      ...(bounds.lastLedger !== undefined && {
        ledgerbounds: { minLedger: 0, maxLedger: bounds.lastLedger + 1 },
      }),
    },
  ).addOperation(operation);

  if (sorobanData) builder.setSorobanData(sorobanData);

  return builder.build();
}

function unsigned(
  tag: UnsignedTransaction["_tag"],
  transaction: Transaction,
): UnsignedTransaction {
  return {
    _tag: tag,
    transaction: transaction.toXdr(),
    payer: transaction.source,
    fee: BigInt(transaction.fee),
    validUntil: timeBound(transaction, "maxTime"),
  };
}

function footprintOf(data: xdr.SorobanTransactionData) {
  const { readOnly, readWrite } = data.resources.footprint;

  return [readOnly, readWrite]
    .map((keys) =>
      keys
        .map((key) => key.toXdr("base64"))
        .toSorted()
        .join(),
    )
    .join("|");
}

function sorobanDataOf(transaction: Transaction) {
  const envelope = transaction.toEnvelope();

  return envelope.type === "envelopeTypeTx" &&
    envelope.value.tx.ext.type === "sorobanData"
    ? envelope.value.tx.ext.value
    : undefined;
}

function earliest(bound: bigint, deadline = bound) {
  return deadline < bound ? deadline : bound;
}

function timeBound(transaction: Transaction, bound: "minTime" | "maxTime") {
  return BigInt(transaction.timeBounds?.[bound] ?? 0);
}

function hashOf(transaction: Transaction) {
  return xdr.encodeBytes(transaction.hash(), "hex");
}

const includedHash = Option.liftThrowable((envelope: string) => {
  const included = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);

  return hashOf(
    included instanceof FeeBumpTransaction
      ? included.innerTransaction
      : included,
  );
});

function settlementOf(
  transaction: Transaction,
  hash: string,
  { successful, ledger, charged, envelope }: LedgerTransaction,
) {
  if (!Option.contains(includedHash(envelope), hash)) {
    return SubmissionStatus.Uncertain({ hash });
  }

  const settlement = {
    hash,
    ledger,
    charge: chargeOf(transaction, charged),
  };

  return successful
    ? SubmissionStatus.Succeeded(settlement)
    : SubmissionStatus.Failed(settlement);
}

function chargeOf(transaction: Transaction, charged: Option.Option<bigint>) {
  return Option.match(charged, {
    onNone: () => NetworkCharge.Missing(),
    onSome: (stroops) =>
      stroops > 0n && stroops <= BigInt(transaction.fee)
        ? NetworkCharge.Charged({ stroops })
        : NetworkCharge.Inconsistent({ stroops }),
  });
}
