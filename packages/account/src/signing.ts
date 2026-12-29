import { Networks, type xdr } from "@stellar/stellar-sdk";
import { Clock, Effect, Fiber, Option, Ref, Schema } from "effect";
import {
  MemoryStorage,
  type SmartAccountConfig,
  SmartAccountKit,
} from "smart-account-kit";

import {
  type CreationEvidence,
  deriveAccount,
  verifyCreation,
  verifyOwnerRule,
} from "./creation.ts";
import { CreationClaim } from "./credential.ts";
import { LedgerUnavailable, TradeRejected } from "./errors.ts";
import { Ledger, RPC_URL } from "./ledger.ts";
import { isUnsignedOwnerCall } from "./owner-call.ts";
import {
  type AccountRelease,
  isRelyingPartyOrigin,
  verifyRelease,
} from "./release.ts";
import {
  contextRuleIds,
  offerTrade,
  SIGNATURE_LEDGERS,
  tradeArgs,
  tradeAuthorization,
  TradeIntent,
  TradeOrder,
  USDC_SAC,
} from "./trade.ts";
import {
  CHALLENGE_LEDGERS,
  CHALLENGE_RULES,
  encodeEntries,
  readChallenge,
} from "./web-auth.ts";
import {
  type Withdrawal,
  WITHDRAWAL_LEDGERS,
  WITHDRAWAL_RULES,
  withdrawalArgs,
  withdrawalAuthorization,
} from "./withdrawal.ts";

export type Passkeys = NonNullable<SmartAccountConfig["webAuthn"]>;

export interface ClaimedAccount extends CreationClaim {
  readonly account: CreationEvidence["account"];
}

export interface QuotedTrade {
  readonly intent: TradeIntent;
  readonly fee: bigint;
}

const CLOCK_LAG_SECONDS = 10n;

const isSameOrder = Schema.toEquivalence(TradeOrder);

export const connectTrader = Effect.fn("connectTrader")(function* (
  release: AccountRelease,
  claimed: ClaimedAccount,
  origin: string,
  passkeys?: Passkeys,
) {
  if (!isRelyingPartyOrigin(release, origin)) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  const claim = yield* Schema.encodeEffect(CreationClaim)(claimed);
  const owner = yield* verifyCreation(release, claim);

  if (owner.account !== claimed.account) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  const kit = yield* connectKit(
    release,
    origin,
    owner,
    claim.credentialId,
    passkeys,
  );

  const ledger = yield* Ledger;
  const latestOffer = yield* Ref.make(0);

  const sign = (
    entry: xdr.SorobanAuthorizationEntry,
    ruleIds: ReadonlyArray<number>,
    expiration: number,
  ) =>
    Effect.tryPromise({
      try: () =>
        kit.signAuthEntry(entry, {
          credentialId: claim.credentialId,
          contextRuleIds: [...ruleIds],
          expiration,
        }),
      catch: (cause) =>
        new TradeRejected({
          reason:
            cause instanceof Error && cause.name === "NotAllowedError"
              ? "cancelled"
              : "signing",
        }),
    });

  const requireUnexpired = Effect.fn("requireUnexpired")(function* (
    intent: TradeIntent,
  ) {
    const { sequence, closeTime } = yield* ledger.latest;

    if (closeTime >= intent.expiresAt) {
      return yield* new TradeRejected({ reason: "quote" });
    }

    return sequence;
  });

  const prepare = Effect.fn("prepareTrade")(function* (
    order: TradeOrder,
    { intent, fee }: QuotedTrade,
  ) {
    const offer = yield* Ref.updateAndGet(latestOffer, (count) => count + 1);

    if (!isSameOrder(order, intent)) {
      return yield* new TradeRejected({ reason: "authorization" });
    }

    const checkingExpiry = yield* Effect.forkScoped(requireUnexpired(intent));

    const recording = yield* Effect.forkScoped(
      ledger.record(
        release.sponsor,
        intent.market,
        intent.action,
        tradeArgs(owner.account, intent),
      ),
    );

    const { live } = yield* Effect.all(
      {
        release: verifyRelease(release),
        rule: verifyOwnerRule(release, deriveAccount(release, owner)),
        live: offerTrade(release, order),
      },
      { concurrency: "unbounded" },
    );

    const { cutoff } = live;

    if (
      intent.minOut !== live.intent.minOut ||
      fee !== live.fee ||
      intent.expiresAt > cutoff ||
      intent.expiresAt > live.intent.expiresAt + CLOCK_LAG_SECONDS
    ) {
      return yield* new TradeRejected({ reason: "quote" });
    }

    yield* Fiber.join(checkingExpiry);

    const recorded = yield* Fiber.join(recording);

    if (Option.isNone(recorded)) {
      return yield* new TradeRejected({ reason: "refused" });
    }

    const unsigned = yield* exactEntry(
      recorded.value,
      owner.account,
      tradeAuthorization(owner.account, intent),
    );

    const confirm = Effect.gen(function* () {
      const claimed = yield* Ref.modify(latestOffer, (count) =>
        count === offer ? [true, count + 1] : [false, count],
      );

      if (!claimed) {
        return yield* new TradeRejected({ reason: "superseded" });
      }

      const sequence = yield* requireUnexpired(intent);

      const signed = yield* sign(
        unsigned,
        contextRuleIds(intent.action),
        sequence + SIGNATURE_LEDGERS[intent.action],
      );

      if ((yield* Ref.get(latestOffer)) !== offer + 1) {
        return yield* new TradeRejected({ reason: "superseded" });
      }

      yield* requireUnexpired(intent);

      return {
        intent: yield* Schema.encodeEffect(TradeIntent)(intent),
        authorization: signed.toXdr("base64"),
      };
    });

    return { intent, fee, cutoff, confirm };
  }, Effect.scoped);

  const answerChallenge = Effect.fn("answerChallenge")(function* (
    challenge: string,
  ) {
    const { server, unsigned } = yield* readChallenge(challenge, owner.account);
    const { sequence } = yield* ledger.latest;

    const signed = yield* sign(
      unsigned,
      CHALLENGE_RULES,
      sequence + CHALLENGE_LEDGERS,
    );

    return encodeEntries([server, signed]);
  });

  const signWithdrawal = Effect.fn("signWithdrawal")(function* (
    withdrawal: Withdrawal,
  ) {
    const { recorded } = yield* Effect.all(
      {
        release: verifyRelease(release),
        rule: verifyOwnerRule(release, deriveAccount(release, owner)),
        recorded: ledger.record(
          release.sponsor,
          USDC_SAC,
          "transfer",
          withdrawalArgs(owner.account, withdrawal),
        ),
      },
      { concurrency: "unbounded" },
    );

    if (Option.isNone(recorded)) {
      return yield* new TradeRejected({ reason: "refused" });
    }

    const unsigned = yield* exactEntry(
      recorded.value,
      owner.account,
      withdrawalAuthorization(owner.account, withdrawal),
    );

    const { sequence } = yield* ledger.latest;

    const signed = yield* sign(
      unsigned,
      WITHDRAWAL_RULES,
      sequence + WITHDRAWAL_LEDGERS,
    );

    return {
      creation: claimed,
      withdrawal,
      authorization: signed.toXdr("base64"),
    };
  });

  return { account: owner.account, prepare, answerChallenge, signWithdrawal };
});

const connectKit = Effect.fn("connectKit")(function* (
  release: AccountRelease,
  origin: string,
  owner: CreationEvidence,
  credentialId: string,
  passkeys: Passkeys | undefined,
) {
  const storage = new MemoryStorage();
  const connectedAt = yield* Clock.currentTimeMillis;

  const connection = yield* Effect.tryPromise({
    try: async () => {
      await storage.save({
        credentialId,
        publicKey: owner.publicKey,
        contractId: owner.account,
        createdAt: connectedAt,
        isPrimary: true,
        deploymentStatus: "deployed",
        birthWasmHash: owner.accountWasmHash,
        creationTransactionHash: owner.transactionHash,
        creationLedger: owner.ledger,
        birthConstructorArgsHash: owner.constructorArgsHash,
      });
      await storage.saveSession({
        contractId: owner.account,
        credentialId,
        connectedAt,
      });

      const config: SmartAccountConfig = {
        rpcUrl: RPC_URL,
        networkPassphrase: Networks.TESTNET,
        accountWasmHash: release.accountWasmHash,
        webauthnVerifierAddress: release.verifier.address,
        rpId: release.relyingPartyId,
        allowedOrigins: [origin],
        indexerUrl: false,
        storage,
      };

      if (passkeys) config.webAuthn = passkeys;

      const kit = new SmartAccountKit(config);

      return { kit, wallet: await kit.connectWallet() };
    },
    catch: () => new LedgerUnavailable({ request: "connectWallet" }),
  });

  if (connection.wallet?.contractId !== owner.account) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  return connection.kit;
});

const exactEntry = Effect.fn("exactEntry")(function* (
  recorded: ReadonlyArray<xdr.SorobanAuthorizationEntry>,
  owner: string,
  call: xdr.SorobanAuthorizedInvocation,
) {
  const [entry] = recorded;

  if (!entry || !isUnsignedOwnerCall(recorded, owner, call)) {
    return yield* new TradeRejected({ reason: "authorization" });
  }

  return entry;
});
