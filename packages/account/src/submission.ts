import {
  Account,
  Address,
  BASE_FEE,
  FeeBumpTransaction,
  nativeToScVal,
  Networks,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Context, Data, Effect, Layer, Match, Option, Schema } from "effect";
import { signerToScVal } from "smart-account-kit";

import { CreationClaim, deriveAccount, verifyCreation } from "./creation.ts";
import { SubmissionRejected } from "./errors.ts";
import { Ledger, type LedgerTransaction } from "./ledger.ts";
import { AccountRelease, TreasuryId, verifyRelease } from "./release.ts";
import {
  contextRuleIds,
  invocation,
  isOwnerTrade,
  isUnsignedOwnerTrade,
  SIGNATURE_LEDGERS,
  tradeArgs,
  TradeIntent,
  USDC_SAC,
  verifyMarket,
} from "./trade.ts";

export const TEST_CREDIT = 100_000_000n;

const TRANSACTION_SECONDS = 30n;

const RPC_LEDGER_LAG = 2;

export const SubmissionConfig = Schema.Struct({
  release: AccountRelease,
  treasury: TreasuryId,
}).check(
  Schema.makeFilter(
    ({ release, treasury }) => String(release.sponsor) !== String(treasury),
  ),
);

export type SubmissionConfig = typeof SubmissionConfig.Type;

export const SubmissionRequest = Schema.Union([
  Schema.TaggedStruct("AccountCreation", {
    credentialId: CreationClaim.fields.credentialId,
    publicKey: CreationClaim.fields.publicKey,
  }),
  Schema.TaggedStruct("Trade", {
    creation: CreationClaim,
    intent: TradeIntent,
    authorization: Schema.String,
  }),
  Schema.TaggedStruct("TreasuryPayment", { creation: CreationClaim }),
]);

export type SubmissionRequest = typeof SubmissionRequest.Type;

type RequestOf<Tag> = Extract<SubmissionRequest, { readonly _tag: Tag }>;

export interface UnsignedTransaction {
  readonly _tag: "Operation" | "Restore";
  readonly transaction: string;
  readonly payer: string;
  readonly fee: bigint;
  readonly validUntil: bigint;
}

export type SubmissionStatus = Data.TaggedEnum<{
  Succeeded: { readonly hash: string; readonly ledger: number };
  Failed: { readonly hash: string; readonly ledger: number };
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
        assemble: (
          submitted: typeof SubmissionRequest.Encoded,
          sequence: bigint,
        ) => assemble(config, submitted, sequence).pipe(provided),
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

const assemble = Effect.fn("assemble")(function* (
  config: SubmissionConfig,
  submitted: typeof SubmissionRequest.Encoded,
  sequence: bigint,
) {
  const request = yield* Schema.decodeEffect(SubmissionRequest)(submitted);
  const plan = yield* rebuild(config, request);
  const ledger = yield* Ledger;

  const requireCurrent = Effect.gen(function* () {
    const latest = yield* ledger.latest;
    yield* plan.requireCurrent(latest);

    return latest.closeTime;
  });

  const lifetime = (openedAt: bigint) => ({
    minTime: openedAt,
    maxTime: earliest(openedAt + TRANSACTION_SECONDS, plan.deadline),
    lastLedger: plan.lastLedger,
  });

  const draft = compose(
    plan.payer,
    sequence,
    lifetime(yield* requireCurrent),
    plan.operation,
  );

  const simulation = yield* ledger.enforce(draft);

  if (rpc.Api.isSimulationError(simulation)) {
    return yield* new SubmissionRejected({ reason: "simulation" });
  }

  const checkedAt = yield* requireCurrent;

  if (rpc.Api.isSimulationRestore(simulation)) {
    return unsigned(
      "Restore",
      compose(
        plan.payer,
        sequence,
        {
          minTime: checkedAt,
          maxTime: checkedAt + TRANSACTION_SECONDS,
        },
        Operation.restoreFootprint({}),
        simulation.restorePreamble.transactionData.build(),
      ),
    );
  }

  const unsimulated = compose(
    plan.payer,
    sequence,
    lifetime(checkedAt),
    plan.operation,
  );

  return unsigned(
    "Operation",
    rpc.assembleTransaction(unsimulated, simulation).build(),
  );
});

interface Plan {
  readonly payer: string;
  readonly operation: xdr.Operation;
  readonly deadline: Option.Option<bigint>;
  readonly lastLedger: number | undefined;
  requireCurrent(latest: {
    readonly sequence: number;
    readonly closeTime: bigint;
  }): Effect.Effect<void, SubmissionRejected>;
}

const unbounded = {
  deadline: Option.none<bigint>(),
  lastLedger: undefined,
  requireCurrent: () => Effect.void,
};

function rebuild(config: SubmissionConfig, request: SubmissionRequest) {
  return Match.value(request).pipe(
    Match.tagsExhaustive({
      AccountCreation: (creation) => accountCreation(config, creation),
      Trade: (trade) => ownerTrade(config, trade),
      TreasuryPayment: (payment) => treasuryPayment(config, payment),
    }),
  );
}

const accountCreation = Effect.fn("accountCreation")(function* (
  { release }: SubmissionConfig,
  passkey: RequestOf<"AccountCreation">,
) {
  yield* verifyRelease(release);

  const ledger = yield* Ledger;
  const derived = deriveAccount(release, passkey);

  if (Option.isSome(yield* ledger.executableHash(derived.account))) {
    return yield* new SubmissionRejected({ reason: "exists" });
  }

  const create = new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({
        address: Address.fromString(release.sponsor).toScAddress(),
        salt: derived.salt,
      }),
    ),
    executable: xdr.ContractExecutable.contractExecutableWasm(
      xdr.decodeBytes(release.accountWasmHash, "hex"),
    ),
    constructorArgs: derived.constructorArgs,
  });

  const deployer = bySource(
    new xdr.SorobanAuthorizedInvocation({
      function:
        xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
          create,
        ),
      subInvocations: [],
    }),
  );

  return {
    ...unbounded,
    payer: release.sponsor,
    operation: Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeCreateContractV2(create),
      auth: [deployer],
    }),
  } satisfies Plan;
});

const treasuryPayment = Effect.fn("treasuryPayment")(function* (
  { release, treasury }: SubmissionConfig,
  { creation }: RequestOf<"TreasuryPayment">,
) {
  const { account } = yield* verified(release, creation);

  const args = [
    Address.fromString(treasury).toScVal(),
    Address.fromString(account).toScVal(),
    nativeToScVal(TEST_CREDIT, { type: "i128" }),
  ];

  return {
    ...unbounded,
    payer: treasury,
    operation: Operation.invokeContractFunction({
      contract: USDC_SAC,
      function: "transfer",
      args,
      auth: [bySource(invocation(USDC_SAC, "transfer", args))],
    }),
  } satisfies Plan;
});

const ownerTrade = Effect.fn("ownerTrade")(function* (
  { release }: SubmissionConfig,
  { creation, intent, authorization }: RequestOf<"Trade">,
) {
  const owner = yield* verified(release, creation);
  const cutoff = yield* verifyMarket(release, intent.market);

  if (intent.expiresAt > cutoff) {
    return yield* new SubmissionRejected({ reason: "quote" });
  }

  const unauthorized = new SubmissionRejected({ reason: "authorization" });

  const entry = yield* Effect.try({
    try: () => xdr.SorobanAuthorizationEntry.fromXdr(authorization, "base64"),
    catch: () => unauthorized,
  });

  const ledger = yield* Ledger;

  const recorded = yield* ledger.record(
    release.sponsor,
    intent.market,
    intent.action,
    tradeArgs(owner.account, intent),
  );

  if (Option.isNone(recorded)) {
    return yield* new SubmissionRejected({ reason: "simulation" });
  }

  if (!isUnsignedOwnerTrade(recorded.value, owner.account, intent)) {
    return yield* unauthorized;
  }

  const { signer } = deriveAccount(release, owner);

  if (
    entry.credentials.type !== "sorobanCredentialsAddressV2" ||
    !isOwnerTrade(entry, owner.account, intent) ||
    !namesOnly(
      entry.credentials.addressV2.signature,
      signerToScVal(signer),
      contextRuleIds(intent.action),
    )
  ) {
    return yield* unauthorized;
  }

  const expiration = entry.credentials.addressV2.signatureExpirationLedger;

  return {
    payer: release.sponsor,
    deadline: Option.some(intent.expiresAt - 1n),
    lastLedger: expiration,
    requireCurrent: ({ sequence, closeTime }) => {
      if (closeTime >= intent.expiresAt - 1n) {
        return Effect.fail(new SubmissionRejected({ reason: "quote" }));
      }

      return expiration > sequence &&
        expiration <= sequence + SIGNATURE_LEDGERS + RPC_LEDGER_LAG
        ? Effect.void
        : Effect.fail(unauthorized);
    },
    operation: Operation.invokeContractFunction({
      contract: intent.market,
      function: intent.action,
      args: tradeArgs(owner.account, intent),
      auth: [entry],
    }),
  } satisfies Plan;
});

const verified = Effect.fn("verifiedOwner")(function* (
  release: AccountRelease,
  creation: CreationClaim,
) {
  const claim = yield* Schema.encodeEffect(CreationClaim)(creation);

  return yield* verifyCreation(release, claim);
});

const send = Effect.fn("send")(function* (
  config: SubmissionConfig,
  envelope: string,
) {
  const transaction = yield* submittable(config, envelope);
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

  const { found, latestCloseTime, oldestCloseTime } =
    yield* ledger.rpcTransaction(hash);

  if (Option.isSome(found)) return settled(hash, found.value);

  if (latestCloseTime <= timeBound(transaction, "maxTime")) {
    return SubmissionStatus.Pending({ hash });
  }

  if (oldestCloseTime <= timeBound(transaction, "minTime")) {
    return SubmissionStatus.Expired({ hash });
  }

  const recorded = yield* ledger.historyTransaction(hash);

  return Option.isSome(recorded)
    ? settled(hash, recorded.value)
    : SubmissionStatus.Uncertain({ hash });
});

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

function compose(
  payer: string,
  sequence: bigint,
  bounds: {
    readonly minTime: bigint;
    readonly maxTime: bigint;
    readonly lastLedger?: number | undefined;
  },
  operation: xdr.Operation,
  sorobanData?: xdr.SorobanTransactionData,
) {
  const builder = new TransactionBuilder(
    new Account(payer, String(sequence - 1n)),
    {
      fee: BASE_FEE,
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

function bySource(rootInvocation: xdr.SorobanAuthorizedInvocation) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  });
}

function namesOnly(
  signature: xdr.ScVal,
  signer: xdr.ScVal,
  ruleIds: ReadonlyArray<number>,
) {
  if (signature.type !== "scvMap") return false;

  const [rules, signers, ...others] = signature.map ?? [];

  if (others.length > 0 || signers?.val.type !== "scvMap") return false;

  const [only, ...more] = signers.val.map ?? [];
  const expected = xdr.ScVal.scvVec(ruleIds.map((id) => xdr.ScVal.scvU32(id)));

  return (
    more.length === 0 &&
    only?.key.toXdr("base64") === signer.toXdr("base64") &&
    rules?.val.toXdr("base64") === expected.toXdr("base64")
  );
}

function earliest(bound: bigint, deadline: Option.Option<bigint>) {
  return Option.match(deadline, {
    onNone: () => bound,
    onSome: (limit) => (limit < bound ? limit : bound),
  });
}

function timeBound(transaction: Transaction, bound: "minTime" | "maxTime") {
  return BigInt(transaction.timeBounds?.[bound] ?? 0);
}

function hashOf(transaction: Transaction) {
  return xdr.encodeBytes(transaction.hash(), "hex");
}

function settled(hash: string, { successful, ledger }: LedgerTransaction) {
  return successful
    ? SubmissionStatus.Succeeded({ hash, ledger })
    : SubmissionStatus.Failed({ hash, ledger });
}
