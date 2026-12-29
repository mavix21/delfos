import { ContractId } from "@delfos/account/release";
import { Schema } from "effect";
import { delMany, get, set } from "idb-keyval";

import { transferKeys } from "../cash/record";

const network = "stellar-testnet";

const isContract = Schema.is(ContractId);

export async function rememberedAccount() {
  const account = await get(network);

  return isContract(account) ? account : null;
}

export const remember = (account: typeof ContractId.Type) =>
  set(network, account);

export async function forget() {
  const account = await rememberedAccount();

  return delMany([network, ...(account ? transferKeys(account) : [])]);
}
