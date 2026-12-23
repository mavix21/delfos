import { p256 } from "@noble/curves/nist.js";
import { hash, xdr } from "@stellar/stellar-sdk";
import { Schema } from "effect";

import type { Passkeys } from "./signing.ts";

const USER_PRESENT_VERIFIED_AND_BACKED_UP = 0x1d;

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const utf8 = (text: string) => new TextEncoder().encode(text);

export interface Assertion {
  readonly type: string;
  readonly challenge: string;
  readonly origin: string;
  readonly crossOrigin: boolean;
  readonly topOrigin?: string;
  readonly rpId: string;
  readonly flags: number;
  readonly secretKey: Uint8Array;
}

export function softwarePasskey(rpId: string) {
  const secretKey = hash(utf8("delfos test passkey"));
  const rawId = hash(utf8("delfos test credential"));
  const credentialId = base64Url(rawId);

  const passkeys = (
    duringPrompt: () => void = () => {},
    altered: (honest: Assertion) => Assertion = (honest) => honest,
  ): Passkeys => ({
    startRegistration: () =>
      Promise.reject(new Error("Trading never creates a passkey")),
    startAuthentication: async ({ optionsJSON }) => {
      duringPrompt();

      const assertion = altered({
        type: "webauthn.get",
        challenge: optionsJSON.challenge,
        origin: `https://${rpId}`,
        crossOrigin: false,
        rpId,
        flags: USER_PRESENT_VERIFIED_AND_BACKED_UP,
        secretKey,
      });

      const clientData = utf8(
        JSON.stringify({
          type: assertion.type,
          challenge: assertion.challenge,
          origin: assertion.origin,
          crossOrigin: assertion.crossOrigin,
          topOrigin: assertion.topOrigin,
        }),
      );

      const authenticatorData = bytes(
        hash(utf8(assertion.rpId)),
        Uint8Array.of(assertion.flags, 0, 0, 0, 0),
      );

      const { r, s } = p256.Signature.fromBytes(
        p256.sign(
          bytes(authenticatorData, hash(clientData)),
          assertion.secretKey,
        ),
      );

      const highS = new p256.Signature(r, p256.Point.Fn.neg(s));

      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64Url(clientData),
          authenticatorData: base64Url(authenticatorData),
          signature: base64Url(highS.toBytes("der")),
        },
      };
    },
  });

  const publicKey = p256.getPublicKey(secretKey, false);

  return {
    credentialId,
    publicKey: base64Url(publicKey),
    keyData: xdr.encodeBytes(bytes(publicKey, rawId), "hex"),
    passkeys,
  };
}

function bytes(...parts: Array<Uint8Array>) {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}
