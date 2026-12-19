import { Context, Effect, Layer, Redacted, Schema } from "effect";
import * as Aead from "effect/crypto/Aead";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvelopeUnreadable, RelayerMisconfigured } from "./errors.ts";

const { keyLength, nonceLength } = Aead.aes256Gcm;

export const EnvelopeKey = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter((bytes: Uint8Array) => bytes.length === keyLength),
);

export interface EnvelopeIdentity {
  readonly hash: string;
  readonly network: string;
  readonly payer: string;
  readonly sequence: bigint;
}

export class EnvelopeVault extends Context.Service<EnvelopeVault>()(
  "@delfos/relayer/EnvelopeVault",
  {
    make: Effect.fn("makeEnvelopeVault")(function* (
      encodedKey: Redacted.Redacted,
    ) {
      const aead = yield* Aead.Aead;
      const random = yield* SecureRandom.SecureRandom;

      const key = yield* Schema.decodeEffect(EnvelopeKey)(
        Redacted.value(encodedKey),
      ).pipe(
        Effect.flatMap((bytes) => Aead.key(Aead.aes256Gcm, bytes)),
        Effect.mapError(
          () => new RelayerMisconfigured({ setting: "envelope key" }),
        ),
      );

      return {
        seal: Effect.fn("sealEnvelope")(function* (
          identity: EnvelopeIdentity,
          envelope: string,
        ) {
          const nonce = yield* random.randomBytes(nonceLength);

          const sealed = yield* aead.encrypt(
            key,
            new TextEncoder().encode(envelope),
            { nonce, aad: boundTo(identity) },
          );

          return new Uint8Array([...nonce, ...sealed]);
        }),
        open: Effect.fn("openEnvelope")(function* (
          identity: EnvelopeIdentity,
          sealed: Uint8Array,
        ) {
          const envelope = yield* aead
            .decrypt(key, sealed.subarray(nonceLength), {
              nonce: sealed.subarray(0, nonceLength),
              aad: boundTo(identity),
            })
            .pipe(
              Effect.mapError(
                () => new EnvelopeUnreadable({ hash: identity.hash }),
              ),
            );

          return new TextDecoder().decode(envelope);
        }),
      };
    }),
  },
) {
  static readonly layer = (key: Redacted.Redacted) =>
    Layer.effect(EnvelopeVault, EnvelopeVault.make(key)).pipe(
      Layer.provide(Aead.layerWebCrypto),
      Layer.provide(SecureRandom.layerWebCrypto),
    );
}

function boundTo({ network, payer, sequence, hash }: EnvelopeIdentity) {
  return new TextEncoder().encode([network, payer, sequence, hash].join("\n"));
}
