import {
  Address,
  buildAuthorizationEntryPreimage,
  hash,
  Keypair,
  Networks,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { TradeRejected } from "./errors.ts";
import { invocation } from "./owner-call.ts";

export const ANCHOR_DOMAIN = "testanchor.stellar.org";

const ANCHOR_SIGNING_KEY =
  "GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR";

const WEB_AUTH_CONTRACT =
  "CD3LA6RKF5D2FN2R2L57MWXLBRSEWWENE74YBEFZSSGNJRJGICFGQXMX";

export const CHALLENGE_LEDGERS = 60;

export const CHALLENGE_RULES = [0];

const ChallengeArgs = Schema.Tuple([Schema.Struct({ nonce: Schema.String })]);

const ServerSignature = Schema.Tuple([
  Schema.Struct({ signature: Schema.Uint8Array }),
]);

const carrier = xdr.HostFunction.hostFunctionTypeUploadContractWasm(
  new Uint8Array(),
);

const carrierBytes = carrier.toXdr();

export function encodeEntries(entries: Array<xdr.SorobanAuthorizationEntry>) {
  const carried = new xdr.InvokeHostFunctionOp({
    hostFunction: carrier,
    auth: entries,
  }).toXdr();

  return xdr.encodeBytes(carried.subarray(carrierBytes.length), "base64");
}

const decodeEntries = Option.liftThrowable((encoded: string) => {
  const entries = xdr.decodeBytes(encoded, "base64");
  const carried = new Uint8Array(carrierBytes.length + entries.length);

  carried.set(carrierBytes);
  carried.set(entries, carrierBytes.length);

  return xdr.InvokeHostFunctionOp.fromXdr(carried).auth;
});

export const readChallenge = Effect.fn("readChallenge")(function* (
  challenge: string,
  account: string,
) {
  const entries = Option.getOrElse(decodeEntries(challenge), () => []);

  const server = entries.find(
    (entry) => signerOf(entry) === ANCHOR_SIGNING_KEY,
  );

  const unsigned = entries.find((entry) => signerOf(entry) === account);
  const expected = unsigned && expectedCall(unsigned, account);

  if (
    entries.length !== 2 ||
    !server ||
    !unsigned ||
    !expected ||
    entries.some(
      ({ rootInvocation }) => rootInvocation.toXdr("base64") !== expected,
    ) ||
    !isSignedByAnchor(server)
  ) {
    return yield* new TradeRejected({ reason: "authorization" });
  }

  return { server, unsigned };
});

function signerOf({ credentials }: xdr.SorobanAuthorizationEntry) {
  return credentials.type === "sorobanCredentialsAddress"
    ? Address.fromScAddress(credentials.address.address).toString()
    : undefined;
}

function expectedCall(
  { rootInvocation }: xdr.SorobanAuthorizationEntry,
  account: string,
) {
  const called = rootInvocation.function;

  const args =
    called.type === "sorobanAuthorizedFunctionTypeContractFn"
      ? called.contractFn.args.map((arg) => scValToNative(arg))
      : [];

  return Schema.decodeUnknownOption(ChallengeArgs)(args).pipe(
    Option.map(([{ nonce }]) =>
      invocation(WEB_AUTH_CONTRACT, "web_auth_verify", [
        strings([
          ["account", account],
          ["home_domain", ANCHOR_DOMAIN],
          ["nonce", nonce],
          ["web_auth_domain", ANCHOR_DOMAIN],
          ["web_auth_domain_account", ANCHOR_SIGNING_KEY],
        ]),
      ]).toXdr("base64"),
    ),
    Option.getOrUndefined,
  );
}

function strings(fields: ReadonlyArray<readonly [string, string]>) {
  return xdr.ScVal.scvMap(
    fields.map(
      ([key, value]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val: xdr.ScVal.scvString(value),
        }),
    ),
  );
}

function isSignedByAnchor(entry: xdr.SorobanAuthorizationEntry) {
  if (entry.credentials.type !== "sorobanCredentialsAddress") return false;

  const { signature, signatureExpirationLedger } = entry.credentials.address;

  const payload = hash(
    buildAuthorizationEntryPreimage(
      entry,
      signatureExpirationLedger,
      Networks.TESTNET,
    ).toXdr(),
  );

  return Schema.decodeUnknownOption(ServerSignature)(
    scValToNative(signature),
  ).pipe(
    Option.exists(([signed]) =>
      Keypair.fromPublicKey(ANCHOR_SIGNING_KEY).verify(
        payload,
        signed.signature,
      ),
    ),
  );
}
