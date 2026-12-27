import { ContractId } from "@delfos/account/release";
import { notFound } from "@tanstack/react-router";
import { Schema } from "effect";

const isContract = Schema.is(ContractId);

export function contract(address: string) {
  if (!isContract(address)) throw notFound();

  return address;
}
