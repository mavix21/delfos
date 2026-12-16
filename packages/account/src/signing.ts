import { Address, Networks, xdr } from "@stellar/stellar-sdk";
import { Clock, Effect, Option, Ref, Schema } from "effect";
import {
  MemoryStorage,
  type SmartAccountConfig,
  SmartAccountKit,
} from "smart-account-kit";

import {
  CreationClaim,
  type CreationEvidence,
  deriveAccount,
  verifyCreation,
  verifyOwnerRule,
} from "./creation.ts";
import { LedgerUnavailable, TradeRejected } from "./errors.ts";
import { Ledger, RPC_URL } from "./ledger.ts";
import { type AccountRelease, verifyRelease } from "./release.ts";
import {
  quoteTrade,
  tradeArgs,
  tradeAuthorization,
  TradeIntent,
  TradeOrder,
  verifyMarket,
} from "./trade.ts";

const SIGNATURE_LEDGERS = 12;

export type Passkeys = NonNullable<SmartAccountConfig["webAuthn"]>;

export const connectTrader = Effect.fn("connectTrader")(function* (
  release: AccountRelease,
  evidence: CreationEvidence,
  passkeys?: Passkeys,
) {
  const claim = yield* Schema.encodeEffect(CreationClaim)(evidence);
  const owner = yield* verifyCreation(release, claim);

  if (owner.account !== evidence.account) {
    return yield* new TradeRejected({ reason: "connection" });
  }

  const kit = yield* connectKit(release, owner, claim.credentialId, passkeys);
  const ledger = yield* Ledger;
  const latestOffer = yield* Ref.make(0);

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
    submitted: typeof TradeOrder.Encoded,
  ) {
    const offer = yield* Ref.updateAndGet(latestOffer, (count) => count + 1);
    const order = yield* Schema.decodeEffect(TradeOrder)(submitted);

    yield* verifyRelease(release);
    yield* verifyOwnerRule(release, deriveAccount(release, owner));
    const cutoff = yield* verifyMarket(release, order.market);
    const { intent, fee } = yield* quoteTrade(release, order);

    yield* requireUnexpired(intent);

    if (intent.expiresAt > cutoff) {
      return yield* new TradeRejected({ reason: "quote" });
    }

    const recorded = yield* ledger.record(
      release.sponsor,
      intent.market,
      intent.action,
      tradeArgs(owner.account, intent),
    );

    if (Option.isNone(recorded)) {
      return yield* new TradeRejected({ reason: "refused" });
    }

    const unsigned = yield* exactEntry(owner.account, intent, recorded.value);

    const confirm = Effect.gen(function* () {
      const claimed = yield* Ref.modify(latestOffer, (count) =>
        count === offer ? [true, count + 1] : [false, count],
      );

      if (!claimed) {
        return yield* new TradeRejected({ reason: "superseded" });
      }

      const sequence = yield* requireUnexpired(intent);

      const signed = yield* Effect.tryPromise({
        try: () =>
          kit.signAuthEntry(unsigned, {
            credentialId: claim.credentialId,
            contextRuleIds: intent.action === "buy" ? [0, 0] : [0],
            expiration: sequence + SIGNATURE_LEDGERS,
          }),
        catch: (cause) =>
          new TradeRejected({
            reason:
              cause instanceof Error && cause.name === "NotAllowedError"
                ? "cancelled"
                : "signing",
          }),
      });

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
  });

  return { account: owner.account, prepare };
});

const connectKit = Effect.fn("connectKit")(function* (
  release: AccountRelease,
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
        allowedOrigins: [`https://${release.relyingPartyId}`],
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
  owner: string,
  intent: TradeIntent,
  recorded: ReadonlyArray<xdr.SorobanAuthorizationEntry>,
) {
  const [entry, ...others] = recorded;

  if (
    others.length > 0 ||
    entry?.credentials.type !== "sorobanCredentialsAddressV2" ||
    entry.credentials.addressV2.signature.type !== "scvVoid" ||
    Address.fromScAddress(entry.credentials.addressV2.address).toString() !==
      owner ||
    entry.rootInvocation.toXdr("base64") !==
      tradeAuthorization(owner, intent).toXdr("base64")
  ) {
    return yield* new TradeRejected({ reason: "authorization" });
  }

  return entry;
});
