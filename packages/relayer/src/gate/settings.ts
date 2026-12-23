import {
  ACCOUNT_WASM_HASH,
  LOCAL_RELYING_PARTY,
  WEBAUTHN_VERIFIER,
  WEBAUTHN_VERIFIER_WASM_HASH,
} from "@delfos/account/release";
import { SubmissionConfig } from "@delfos/account/sponsored-operation";
import { Keypair } from "@stellar/stellar-sdk";
import { Effect, type Option, Redacted, Schema } from "effect";

import { EnvelopeKey } from "../envelope-vault.ts";
import { GateClosed } from "../errors.ts";
import { DAILY_FEE_CEILING } from "../journal.ts";
import type { RelayerConfig } from "../relayer.ts";

import { turnstile, type Turnstile } from "./turnstile.ts";

export { challengePage, turnstile } from "./turnstile.ts";

const INCLUSION_FEE = "10000";

export interface WorkerEnv {
  readonly TURNSTILE_HOST?: string;
  readonly TURNSTILE_SITE_KEY?: string;
  readonly TURNSTILE_SECRET?: string;
  readonly DATABASE_URL?: string;
  readonly SPONSOR_SECRET?: string;
  readonly TREASURY_SECRET?: string;
  readonly ENVELOPE_KEY?: string;
  readonly RELYING_PARTY_ID?: string;
}

const Variables = Schema.Struct({
  DATABASE_URL: Schema.NonEmptyString,
  SPONSOR_SECRET: Schema.NonEmptyString,
  TREASURY_SECRET: Schema.NonEmptyString,
  ENVELOPE_KEY: Schema.toEncoded(EnvelopeKey),
  RELYING_PARTY_ID: Schema.NonEmptyString,
});

export interface GateSettings extends RelayerConfig {
  readonly widget: Option.Option<Turnstile>;
  readonly databaseUrl: Redacted.Redacted;
  readonly release: SubmissionConfig["release"];
}

const addressOf = (secret: string) =>
  Effect.try({
    try: () => Keypair.fromSecret(secret).publicKey(),
    catch: () => new GateClosed(),
  });

export const readSettings = Effect.fn("readSettings")(
  function* (env: WorkerEnv, acceptsLocalhost: boolean) {
    const variables = yield* Schema.decodeUnknownEffect(Variables)(env);

    const submission: typeof SubmissionConfig.Encoded = {
      release: {
        accountWasmHash: ACCOUNT_WASM_HASH,
        verifier: {
          address: WEBAUTHN_VERIFIER,
          wasmHash: WEBAUTHN_VERIFIER_WASM_HASH,
        },
        sponsor: yield* addressOf(variables.SPONSOR_SECRET),
        relyingPartyId: variables.RELYING_PARTY_ID,
        exclusiveRelyingPartyControl: true,
      },
      treasury: yield* addressOf(variables.TREASURY_SECRET),
      inclusionFee: INCLUSION_FEE,
    };

    const { release } =
      yield* Schema.decodeEffect(SubmissionConfig)(submission);

    if (release.relyingPartyId === LOCAL_RELYING_PARTY && !acceptsLocalhost) {
      return yield* new GateClosed();
    }

    return {
      widget: turnstile(env),
      submission,
      release,
      keys: {
        sponsor: Redacted.make(variables.SPONSOR_SECRET),
        treasury: Redacted.make(variables.TREASURY_SECRET),
      },
      envelopeKey: Redacted.make(variables.ENVELOPE_KEY),
      dailyFeeBudget: DAILY_FEE_CEILING,
      databaseUrl: Redacted.make(variables.DATABASE_URL),
    } satisfies GateSettings;
  },
  Effect.mapError(() => new GateClosed()),
);
