import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";

export function invocation(
  contract: string,
  method: string,
  args: Array<xdr.ScVal>,
  calls: Array<xdr.SorobanAuthorizedInvocation> = [],
) {
  return new xdr.SorobanAuthorizedInvocation({
    function:
      xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contract).toScAddress(),
          functionName: method,
          args,
        }),
      ),
    subInvocations: calls,
  });
}

export function i128(value: bigint) {
  return nativeToScVal(value, { type: "i128" });
}

export function isUnsignedOwnerCall(
  recorded: ReadonlyArray<xdr.SorobanAuthorizationEntry>,
  owner: string,
  call: xdr.SorobanAuthorizedInvocation,
) {
  const [entry, ...others] = recorded;

  return (
    others.length === 0 &&
    entry?.credentials.type === "sorobanCredentialsAddressV2" &&
    entry.credentials.addressV2.signature.type === "scvVoid" &&
    isOwnerCall(entry, owner, call)
  );
}

export function isOwnerCall(
  entry: xdr.SorobanAuthorizationEntry,
  owner: string,
  call: xdr.SorobanAuthorizedInvocation,
) {
  return (
    entry.credentials.type === "sorobanCredentialsAddressV2" &&
    Address.fromScAddress(entry.credentials.addressV2.address).toString() ===
      owner &&
    entry.rootInvocation.toXdr("base64") === call.toXdr("base64")
  );
}
