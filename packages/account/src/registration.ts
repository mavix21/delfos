import { p256 } from "@noble/curves/nist.js";
import { decode, decodeFirst } from "cborg";
import { Option, Schema } from "effect";

import {
  accountForCredential,
  CreationClaim,
  type Passkey,
} from "./creation.ts";
import { isAuthenticatorData } from "./owner-proof.ts";
import {
  type AccountRelease,
  ContractId,
  isRelyingPartyOrigin,
} from "./release.ts";

export const Registration = Schema.Struct({
  account: ContractId,
  credentialId: CreationClaim.fields.credentialId,
  clientDataJSON: Schema.Uint8ArrayFromBase64Url,
  attestationObject: Schema.Uint8ArrayFromBase64Url,
});

const Client = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("webauthn.create"),
    challenge: Schema.String,
    origin: Schema.String,
    crossOrigin: Schema.optionalKey(Schema.Literal(false)),
    topOrigin: Schema.optionalKey(Schema.Never),
  }),
);

const Attestation = Schema.Struct({
  fmt: Schema.Literal("none"),
  attStmt: Schema.Struct({}),
  authData: Schema.Uint8Array,
});

const Key = Schema.ReadonlyMap(
  Schema.Int,
  Schema.Union([Schema.Int, Schema.Uint8Array]),
);

const cbor = {
  rejectDuplicateMapKeys: true,
  allowIndefinite: false,
  rejectInvalidUtf8: true,
};

const utf8 = new TextDecoder("utf-8", { fatal: true });
const EXTENSIONS = 0x80;
const ID_OFFSET = 55;

export const verifyRegistration = Option.liftThrowable(
  (
    release: AccountRelease,
    origin: string,
    challenge: string,
    registration: typeof Registration.Type,
  ): Passkey => {
    const { credentialId, account, clientDataJSON, attestationObject } =
      registration;

    const client = Schema.decodeSync(Client)(utf8.decode(clientDataJSON));

    if (
      client.challenge !== challenge ||
      client.origin !== origin ||
      !isRelyingPartyOrigin(release, origin) ||
      accountForCredential(release, credentialId) !== account
    ) {
      throw new Error("Registration mismatch");
    }

    const { authData } = Schema.decodeUnknownSync(Attestation, {
      onExcessProperty: "error",
    })(decode(attestationObject, cbor));

    const length = new DataView(
      authData.buffer,
      authData.byteOffset,
      authData.byteLength,
    ).getUint16(ID_OFFSET - 2);

    if (
      !isAuthenticatorData(release, authData, "registration") ||
      length !== credentialId.length ||
      !credentialId.every((byte, index) => byte === authData[ID_OFFSET + index])
    ) {
      throw new Error("Invalid authenticator data");
    }

    const [encoded, rest] = decodeFirst(authData.subarray(ID_OFFSET + length), {
      ...cbor,
      useMaps: true,
    });

    const key = Schema.decodeUnknownSync(Key)(encoded);

    if (((authData[32] ?? 0) & EXTENSIONS) !== 0) {
      Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
        decode(rest, cbor),
      );
    } else if (rest.length !== 0) {
      throw new Error("Unexpected extensions");
    }

    const x = key.get(-2);
    const y = key.get(-3);

    if (
      key.size !== 5 ||
      key.get(1) !== 2 ||
      key.get(3) !== -7 ||
      key.get(-1) !== 1 ||
      !(x instanceof Uint8Array) ||
      x.length !== 32 ||
      !(y instanceof Uint8Array) ||
      y.length !== 32
    ) {
      throw new Error("Expected an ES256 credential");
    }

    const publicKey = Uint8Array.of(4, ...x, ...y);

    if (!p256.utils.isValidPublicKey(publicKey, false))
      throw new Error("Invalid P-256 point");

    return { credentialId, publicKey };
  },
);
