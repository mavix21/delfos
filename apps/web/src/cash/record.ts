import { Direction, Page } from "@delfos/account/anchor";
import type { ContractId } from "@delfos/account/release";
import { Option, Schema } from "effect";
import { del, get, set, update } from "idb-keyval";

export type Account = typeof ContractId.Type;

const TransferRecord = Schema.Struct({
  direction: Direction,
  id: Schema.String,
  page: Page,
  startedAt: Schema.Finite,
  formSentAt: Schema.optionalKey(Schema.Finite),
  signed: Schema.optionalKey(Schema.String),
  hash: Schema.optionalKey(Schema.String),
});

export type TransferRecord = typeof TransferRecord.Type;

const decode = Schema.decodeUnknownOption(TransferRecord);

const recordKey = (account: Account) => `cash-transfer ${account}`;

const sessionKey = (account: Account) => `anchor-session ${account}`;

export const transferKeys = (account: Account) => [
  recordKey(account),
  sessionKey(account),
];

export const whileSending = <A>(account: Account, send: () => Promise<A>) =>
  navigator.locks.request(recordKey(account), send);

export const storedTransfer = (account: Account) =>
  get(recordKey(account)).then((stored) => Option.getOrNull(decode(stored)));

export const storeTransfer = (account: Account, record: TransferRecord) =>
  set(recordKey(account), record);

export const clearTransfer = (account: Account) => del(recordKey(account));

async function revise(
  account: Account,
  id: string,
  change: (record: TransferRecord) => TransferRecord,
) {
  await update(recordKey(account), (stored) =>
    Option.match(decode(stored), {
      onNone: () => stored,
      onSome: (record) => (record.id === id ? change(record) : record),
    }),
  );

  return storedTransfer(account);
}

export const keepSigned = (account: Account, id: string, signed: string) =>
  revise(account, id, (record) => ({ signed, ...record }));

export const dropSigned = (account: Account, id: string, signed: string) =>
  revise(account, id, (record) => {
    const { signed: kept, ...unsigned } = record;

    return kept === signed ? unsigned : record;
  });

export const keepFormSent = (account: Account, id: string) =>
  revise(account, id, (record) => ({ formSentAt: Date.now(), ...record }));

export const keepHash = (account: Account, id: string, hash: string) =>
  revise(account, id, (record) => ({ ...record, hash }));

const isToken = Schema.is(Schema.NonEmptyString);

export const storedSession = (account: Account) =>
  get(sessionKey(account)).then((token) => (isToken(token) ? token : null));

export const storeSession = (account: Account, token: string) =>
  set(sessionKey(account), token);

export const clearSession = (account: Account) => del(sessionKey(account));
