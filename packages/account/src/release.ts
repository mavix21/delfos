import { hash, Keypair, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import { Effect, Option, Schema } from "effect";

import { ReleaseRejected } from "./errors.ts";
import { accountKey, Ledger } from "./ledger.ts";

const PROTOCOL_VERSION = 30;

export const ACCOUNT_WASM_HASH =
  "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

export const WEBAUTHN_VERIFIER =
  "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

export const WEBAUTHN_VERIFIER_WASM_HASH =
  "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76";

const PUBLIC_KIT_DEPLOYER = Keypair.fromRawEd25519Seed(
  hash(new TextEncoder().encode("openzeppelin-smart-account-kit")),
).publicKey();

export const ContractId = Schema.String.check(
  Schema.makeFilter((value: string) => StrKey.isValidContract(value)),
).pipe(Schema.brand("ContractId"));

const PayerKey = Schema.String.check(
  Schema.makeFilter(
    (value: string) =>
      StrKey.isValidEd25519PublicKey(value) && value !== PUBLIC_KIT_DEPLOYER,
  ),
);

const SponsorId = PayerKey.pipe(Schema.brand("SponsorId"));

export const TreasuryId = PayerKey.pipe(Schema.brand("TreasuryId"));

export const LOCAL_RELYING_PARTY = "localhost";

const LOCAL_ORIGIN = /^http:\/\/localhost(?::[1-9]\d{0,4})?$/;

const RelyingPartyId = Schema.String.check(
  Schema.isPattern(
    /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])$/,
  ),
).pipe(Schema.brand("RelyingPartyId"));

export const AccountRelease = Schema.Struct({
  accountWasmHash: Schema.Literal(ACCOUNT_WASM_HASH),
  verifier: Schema.Struct({
    address: ContractId,
    wasmHash: Schema.Literal(WEBAUTHN_VERIFIER_WASM_HASH),
  }),
  sponsor: SponsorId,
  relyingPartyId: RelyingPartyId,
  exclusiveRelyingPartyControl: Schema.Literal(true),
});

export type AccountRelease = typeof AccountRelease.Type;

export function isRelyingPartyOrigin(
  release: Pick<AccountRelease, "relyingPartyId">,
  origin: string,
) {
  return release.relyingPartyId === LOCAL_RELYING_PARTY
    ? LOCAL_ORIGIN.test(origin)
    : origin === `https://${release.relyingPartyId}`;
}

export const verifyRelease = Effect.fn("verifyRelease")(function* (
  release: AccountRelease,
) {
  const ledger = yield* Ledger;

  const live = yield* Effect.all(
    {
      network: ledger.network,
      hasSponsor: ledger.exists(accountKey(release.sponsor)),
      hasAccountCode: ledger.exists(codeKey(release.accountWasmHash)),
      verifierCode: ledger.executableHash(release.verifier.address),
      hasVerifierCode: ledger.exists(codeKey(release.verifier.wasmHash)),
    },
    { concurrency: "unbounded" },
  );

  const { network, hasSponsor, hasAccountCode } = live;

  if (
    network.passphrase !== Networks.TESTNET ||
    network.protocolVersion !== PROTOCOL_VERSION
  ) {
    return yield* new ReleaseRejected({ reason: "network" });
  }

  if (!hasSponsor) {
    return yield* new ReleaseRejected({ reason: "sponsor" });
  }

  if (!hasAccountCode) {
    return yield* new ReleaseRejected({ reason: "account-code" });
  }

  if (
    !Option.contains(live.verifierCode, release.verifier.wasmHash) ||
    !live.hasVerifierCode
  ) {
    return yield* new ReleaseRejected({ reason: "verifier" });
  }
});

export function codeKey(wasmHash: string) {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: xdr.decodeBytes(wasmHash, "hex") }),
  );
}
