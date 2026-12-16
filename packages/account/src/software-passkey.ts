import { p256 } from "@noble/curves/nist.js";
import { hash, xdr } from "@stellar/stellar-sdk";
import { Schema } from "effect";

import type { Passkeys } from "./signing.ts";

const USER_PRESENT_VERIFIED_AND_BACKED_UP = 0x1d;

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const utf8 = (text: string) => new TextEncoder().encode(text);

export function softwarePasskey(rpId: string) {
  const secretKey = hash(utf8("delfos test passkey"));
  const rawId = hash(utf8("delfos test credential"));
  const credentialId = base64Url(rawId);

  const passkeys = (duringPrompt: () => void = () => {}): Passkeys => ({
    startRegistration: () =>
      Promise.reject(new Error("Trading never creates a passkey")),
    startAuthentication: async ({ optionsJSON }) => {
      duringPrompt();

      const clientData = utf8(
        JSON.stringify({
          type: "webauthn.get",
          challenge: optionsJSON.challenge,
          origin: `https://${rpId}`,
          crossOrigin: false,
        }),
      );

      const authenticatorData = bytes(
        hash(utf8(rpId)),
        Uint8Array.of(USER_PRESENT_VERIFIED_AND_BACKED_UP, 0, 0, 0, 0),
      );

      const signature = p256.sign(
        bytes(authenticatorData, hash(clientData)),
        secretKey,
        { format: "der" },
      );

      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64Url(clientData),
          authenticatorData: base64Url(authenticatorData),
          signature: base64Url(signature),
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
