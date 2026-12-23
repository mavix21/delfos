import { Context, Effect, Layer, Redacted, Schema } from "effect";
import * as Kdf from "effect/crypto/Kdf";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvelopeKey } from "./envelope-vault.ts";
import { RelayerMisconfigured } from "./errors.ts";

const KEY_BYTES = 32;

const Tag = Schema.Uint8ArrayFromBase64Url;

const utf8 = new TextEncoder();

export type SealPurpose =
  | "csrf"
  | "standing"
  | "quote"
  | "registration"
  | "sign-in";

export class RequestSeal extends Context.Service<RequestSeal>()(
  "@delfos/relayer/RequestSeal",
  {
    make: Effect.fn("makeRequestSeal")(function* (
      encodedKey: Redacted.Redacted,
    ) {
      const mac = yield* Mac.Mac;
      const kdf = yield* Kdf.Kdf;

      const key = yield* Schema.decodeEffect(EnvelopeKey)(
        Redacted.value(encodedKey),
      ).pipe(
        Effect.flatMap((secret) =>
          kdf.derive(Kdf.hkdfSha256, secret, {
            salt: new Uint8Array(),
            info: utf8.encode("delfos request seal"),
            length: KEY_BYTES,
          }),
        ),
        Effect.flatMap((derived) => Mac.key(Mac.hmacSha256, derived)),
        Effect.mapError(
          () => new RelayerMisconfigured({ setting: "envelope key" }),
        ),
      );

      const bound = (purpose: SealPurpose, text: string) =>
        utf8.encode(`${purpose}\n${text}`);

      return {
        seal: (purpose: SealPurpose, text: string) =>
          mac
            .sign(key, bound(purpose, text))
            .pipe(Effect.flatMap(Schema.encodeEffect(Tag)), Effect.orDie),
        isSealed: (purpose: SealPurpose, text: string, tag: string) =>
          Schema.decodeEffect(Tag)(tag).pipe(
            Effect.flatMap((bytes) =>
              mac.verify(key, bytes, bound(purpose, text)),
            ),
            Effect.orElseSucceed(() => false),
          ),
      };
    }),
  },
) {
  static readonly layer = (envelopeKey: Redacted.Redacted) =>
    Layer.effect(RequestSeal, RequestSeal.make(envelopeKey)).pipe(
      Layer.provide(Mac.layerWebCrypto),
      Layer.provide(Kdf.layerWebCrypto),
      Layer.provide(SecureRandom.layerWebCrypto),
    );
}
