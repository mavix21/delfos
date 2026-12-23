import { ContractId } from "@delfos/account/release";
import { Schema } from "effect";
import { del, get, set } from "idb-keyval";

const network = "stellar-testnet";

const isContract = Schema.is(ContractId);

export async function rememberedAccount() {
  const account = await get(network);

  return isContract(account) ? account : null;
}

export const remember = (account: typeof ContractId.Type) =>
  set(network, account);

export const forget = () => del(network);
