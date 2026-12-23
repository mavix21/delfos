import { CreationClaim, type Passkey } from "@delfos/account/creation";
import type { AccountRelease } from "@delfos/account/release";
import { SqlClient } from "effect/sql/SqlClient";
import { Context, Effect, Layer, Option, Schema } from "effect";

import { network } from "./journal.ts";
import { JournalUnavailable } from "./errors.ts";

export const Owner = Schema.Struct({
  credentialId: Schema.Uint8Array,
  publicKey: Schema.Uint8Array,
});

const Confirmed = Schema.Struct({
  ...Owner.fields,
  transactionHash: CreationClaim.fields.transactionHash,
  ledger: CreationClaim.fields.ledger,
});

export class Onboarding extends Context.Service<
  Onboarding,
  {
    registration(
      registrationId: string,
    ): Effect.Effect<Option.Option<Passkey>, JournalUnavailable>;
    creation(
      account: string,
    ): Effect.Effect<Option.Option<CreationClaim>, JournalUnavailable>;
  }
>()("@delfos/relayer/Onboarding") {
  static readonly layer = ({ relyingPartyId, sponsor }: AccountRelease) =>
    Layer.effect(
      Onboarding,
      Effect.gen(function* () {
        const sql = yield* SqlClient;

        return Onboarding.of({
          registration: (id) =>
            sql`
              select credential_id as "credentialId", public_key as "publicKey"
              from passkey_owner where registration_id = ${id}
                and network = ${network} and rp = ${relyingPartyId} and sponsor = ${sponsor}
            `.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Owner))),
              Effect.map(([row]) => Option.fromNullishOr(row)),
              Effect.mapError(
                () => new JournalUnavailable({ operation: "registration" }),
              ),
            ),
          creation: (account) =>
            sql`
              select credential_id as "credentialId", public_key as "publicKey",
                transaction_hash as "transactionHash", ledger
              from passkey_owner where account = ${account}
                and network = ${network} and rp = ${relyingPartyId} and sponsor = ${sponsor}
                and transaction_hash is not null
            `.pipe(
              Effect.flatMap(
                Schema.decodeUnknownEffect(Schema.Array(Confirmed)),
              ),
              Effect.map(([row]) => Option.fromNullishOr(row)),
              Effect.mapError(
                () => new JournalUnavailable({ operation: "creation" }),
              ),
            ),
        });
      }),
    );
}
