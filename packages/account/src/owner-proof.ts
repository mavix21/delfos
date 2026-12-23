import { p256 } from "@noble/curves/nist.js";
import { hash, Networks, xdr } from "@stellar/stellar-sdk";
import { Option, Schema } from "effect";
import {
  computeEntryAuthDigest,
  KNOWN_AUTH_DIGEST_SCHEMES,
} from "smart-account-kit";

import { CreationClaim, type Passkey } from "./creation.ts";
import { type AccountRelease, isRelyingPartyOrigin } from "./release.ts";

const AUTHENTICATOR_DATA_BYTES = 37;
const SIGNATURE_BYTES = 64;

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const BACKUP_ELIGIBLE = 0x08;
const BACKED_UP = 0x10;
const ATTESTED_CREDENTIAL = 0x40;

const ASSERTION_FIELDS = ["authenticator_data", "client_data", "signature"];

const ClientData = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("webauthn.get"),
    challenge: Schema.String,
    origin: Schema.String,
    crossOrigin: Schema.optionalKey(Schema.Literal(false)),
    topOrigin: Schema.optionalKey(Schema.Never),
  }),
);

export const SignIn = Schema.Struct({
  challenge: Schema.String,
  credentialId: CreationClaim.fields.credentialId,
  userHandle: Schema.Uint8ArrayFromBase64Url,
  clientDataJSON: Schema.Uint8ArrayFromBase64Url,
  authenticatorData: Schema.Uint8ArrayFromBase64Url,
  signature: Schema.Uint8ArrayFromBase64Url,
});

export type SignIn = typeof SignIn.Type;

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const utf8 = new TextDecoder("utf-8", { fatal: true });

export function isOwnerAssertion(
  release: AccountRelease,
  owner: Passkey,
  entry: xdr.SorobanAuthorizationEntry,
  ruleIds: ReadonlyArray<number>,
  assertion: Uint8Array,
) {
  const scheme = KNOWN_AUTH_DIGEST_SCHEMES[release.accountWasmHash];

  if (
    scheme === undefined ||
    entry.credentials.type !== "sorobanCredentialsAddressV2"
  ) {
    return false;
  }

  const digest = Option.liftThrowable(computeEntryAuthDigest)(
    Networks.TESTNET,
    entry,
    entry.credentials.addressV2.signatureExpirationLedger,
    [...ruleIds],
    scheme,
  );

  return Option.exists(
    Option.all({ digest, parts: assertionParts(assertion) }),
    ({ digest: { authDigest }, parts }) =>
      isClientData(parts.clientData, base64Url(authDigest), (origin) =>
        isRelyingPartyOrigin(release, origin),
      ) &&
      isAuthenticatorData(release, parts.authenticatorData, "assertion") &&
      parts.signature.length === SIGNATURE_BYTES &&
      isOwnerSignature(owner, parts, { lowS: true }),
  );
}

export function isSignIn(
  release: AccountRelease,
  origin: string,
  owner: Passkey,
  { challenge, clientDataJSON, authenticatorData, signature }: SignIn,
) {
  return (
    isRelyingPartyOrigin(release, origin) &&
    isClientData(clientDataJSON, challenge, (claimed) => claimed === origin) &&
    isAuthenticatorData(release, authenticatorData, "assertion") &&
    isOwnerSignature(
      owner,
      { clientData: clientDataJSON, authenticatorData, signature },
      { format: "der", lowS: false },
    )
  );
}

function assertionParts(assertion: Uint8Array) {
  const decoded = Option.liftThrowable((bytes: Uint8Array) =>
    xdr.ScVal.fromXdr(bytes),
  )(assertion);

  return Option.flatMap(decoded, (value) => {
    const entries = value.type === "scvMap" ? (value.map ?? []) : [];

    const [authenticatorData, clientData, signature] = ASSERTION_FIELDS.map(
      (field, index) => namedBytes(entries[index], field),
    );

    return entries.length === ASSERTION_FIELDS.length &&
      authenticatorData &&
      clientData &&
      signature
      ? Option.some({ authenticatorData, clientData, signature })
      : Option.none();
  });
}

function namedBytes(entry: xdr.ScMapEntry | undefined, field: string) {
  return entry?.key.type === "scvSymbol" &&
    String(entry.key.sym) === field &&
    entry.val.type === "scvBytes"
    ? entry.val.bytes.toBytes()
    : undefined;
}

function isClientData(
  clientData: Uint8Array,
  challenge: string,
  isExpectedOrigin: (origin: string) => boolean,
) {
  return Option.liftThrowable((bytes: Uint8Array) => utf8.decode(bytes))(
    clientData,
  ).pipe(
    Option.flatMap(Schema.decodeUnknownOption(ClientData)),
    Option.exists(
      (client) =>
        client.challenge === challenge && isExpectedOrigin(client.origin),
    ),
  );
}

export function isAuthenticatorData(
  release: AccountRelease,
  authenticatorData: Uint8Array,
  ceremony: "assertion" | "registration",
) {
  const flags = authenticatorData[32] ?? 0;
  const rpIdHash = hash(new TextEncoder().encode(release.relyingPartyId));

  return (
    authenticatorData.length >= AUTHENTICATOR_DATA_BYTES &&
    hex(authenticatorData.subarray(0, 32)) === hex(rpIdHash) &&
    (flags & USER_PRESENT) !== 0 &&
    (flags & USER_VERIFIED) !== 0 &&
    ((flags & BACKED_UP) === 0 || (flags & BACKUP_ELIGIBLE) !== 0) &&
    ((flags & ATTESTED_CREDENTIAL) !== 0) === (ceremony === "registration")
  );
}

function isOwnerSignature(
  owner: Passkey,
  parts: {
    readonly authenticatorData: Uint8Array;
    readonly clientData: Uint8Array;
    readonly signature: Uint8Array;
  },
  encoding: { readonly format?: "der"; readonly lowS: boolean },
) {
  const signed = new Uint8Array(parts.authenticatorData.length + 32);
  signed.set(parts.authenticatorData);
  signed.set(hash(parts.clientData), parts.authenticatorData.length);

  return Option.liftThrowable(() =>
    p256.verify(parts.signature, signed, owner.publicKey, encoding),
  )().pipe(Option.contains(true));
}

function hex(bytes: Uint8Array) {
  return xdr.encodeBytes(bytes, "hex");
}
