import type { SubmissionConfig } from "@delfos/account/sponsored-operation";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { Context, Effect, Layer, Redacted } from "effect";

import { RelayerMisconfigured } from "./errors.ts";
import type { Capability } from "./journal.ts";

export interface PayerKeys {
  readonly sponsor: Redacted.Redacted;
  readonly treasury: Redacted.Redacted;
}

export class Payers extends Context.Service<Payers>()(
  "@delfos/relayer/Payers",
  {
    make: Effect.fn("makePayers")(function* (
      { release, treasury }: typeof SubmissionConfig.Encoded,
      keys: PayerKeys,
    ) {
      const sponsorKey = yield* signingKey(
        "sponsor key",
        keys.sponsor,
        release.sponsor,
      );

      const treasuryKey = yield* signingKey(
        "treasury key",
        keys.treasury,
        treasury,
      );

      return {
        all: [release.sponsor, treasury],
        sponsor: String(release.sponsor),
        capabilityOf: (payer: string): Capability =>
          payer === treasury ? "funding" : "sponsorship",
        sign: (payer: string, unsigned: string) =>
          Effect.sync(() => {
            const transaction = TransactionBuilder.fromXdr(
              unsigned,
              Networks.TESTNET,
            );

            transaction.sign(payer === treasury ? treasuryKey : sponsorKey);

            return transaction.toXdr();
          }),
      };
    }),
  },
) {
  static readonly layer = (
    submission: typeof SubmissionConfig.Encoded,
    keys: PayerKeys,
  ) => Layer.effect(Payers, Payers.make(submission, keys));
}

function signingKey(
  setting: "sponsor key" | "treasury key",
  secret: Redacted.Redacted,
  address: string,
) {
  const misconfigured = new RelayerMisconfigured({ setting });

  return Effect.try({
    try: () => Keypair.fromSecret(Redacted.value(secret)),
    catch: () => misconfigured,
  }).pipe(
    Effect.filterOrFail(
      (key) => key.publicKey() === address,
      () => misconfigured,
    ),
  );
}
