import { Address, hash, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import { Schema } from "effect";

import { type AccountRelease, ContractId } from "./release.ts";

const CredentialId = Schema.Uint8ArrayFromBase64Url.check(
  Schema.makeFilter((id: Uint8Array) => id.length >= 1 && id.length <= 191),
);

const PublicKey = Schema.Uint8ArrayFromBase64Url.check(
  Schema.makeFilter((key: Uint8Array) => key.length === 65 && key[0] === 4),
);

export const Passkey = Schema.Struct({
  credentialId: CredentialId,
  publicKey: PublicKey,
});

export type Passkey = typeof Passkey.Type;

export const Registration = Schema.Struct({
  account: ContractId,
  credentialId: CredentialId,
  clientDataJSON: Schema.Uint8ArrayFromBase64Url,
  attestationObject: Schema.Uint8ArrayFromBase64Url,
});

export const SignIn = Schema.Struct({
  challenge: Schema.String,
  credentialId: CredentialId,
  userHandle: Schema.Uint8ArrayFromBase64Url,
  clientDataJSON: Schema.Uint8ArrayFromBase64Url,
  authenticatorData: Schema.Uint8ArrayFromBase64Url,
  signature: Schema.Uint8ArrayFromBase64Url,
});

export type SignIn = typeof SignIn.Type;

export function accountForCredential(
  release: AccountRelease,
  credentialId: Uint8Array,
) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(Networks.TESTNET)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(release.sponsor).toScAddress(),
          salt: hash(credentialId),
        }),
      ),
    }),
  );

  return ContractId.make(StrKey.encodeContract(hash(preimage.toXdr())));
}
