import { createHash } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ACCOUNT_VERSION = 6 << 3;
const CONTRACT_VERSION = 2 << 3;
const STRKEY_PAYLOAD = 32;

const SCV_U32 = 3;
const SCV_U64 = 5;
const SCV_SYMBOL = 15;
const SCV_VEC = 16;
const SCV_ADDRESS = 18;
const SCV_LEDGER_KEY_CONTRACT_INSTANCE = 20;
const LEDGER_ENTRY_CONTRACT_DATA = 6;
const DURABILITY_PERSISTENT = 1;
const ADDRESS_ACCOUNT = 0;
const ADDRESS_CONTRACT = 1;
const PUBLIC_KEY_ED25519 = 0;
const ENVELOPE_TYPE_CONTRACT_ID = 8;
const CONTRACT_ID_FROM_ADDRESS = 0;

const QUESTION = "btc_higher_v1";
const MARKET_SALT = "btc_market_v1";
const ROUND_LENGTH = 300n;

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

const sha256 = (...parts: ReadonlyArray<Uint8Array>) => {
  const hash = createHash("sha256");

  for (const part of parts) hash.update(part);

  return new Uint8Array(hash.digest());
};

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

const crc16 = (bytes: Uint8Array) => {
  let crc = 0;

  for (const byte of bytes) {
    crc ^= byte << 8;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }

  return crc;
};

const base32 = (bytes: Uint8Array) => {
  let bits = 0;
  let value = 0;
  let text = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      text += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  return bits > 0 ? text + BASE32[(value << (5 - bits)) & 31] : text;
};

const unbase32 = (text: string) => {
  const bytes: Array<number> = [];
  let bits = 0;
  let value = 0;

  for (const character of text) {
    const digit = BASE32.indexOf(character);

    if (digit < 0) throw new RangeError("not a strkey");

    value = (value << 5) | digit;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(bytes);
};

const encodeStrkey = (version: number, payload: Uint8Array) => {
  const body = new Uint8Array([version, ...payload]);
  const checksum = crc16(body);

  return base32(new Uint8Array([...body, checksum & 0xff, checksum >>> 8]));
};

const decodeStrkey = (strkey: string) => {
  const raw = unbase32(strkey);
  const body = raw.subarray(0, raw.length - 2);
  const checksum = crc16(body);

  if (
    raw.length !== STRKEY_PAYLOAD + 3 ||
    raw[raw.length - 2] !== (checksum & 0xff) ||
    raw[raw.length - 1] !== checksum >>> 8
  ) {
    throw new RangeError("not a strkey");
  }

  return { version: body[0], payload: body.subarray(1) };
};

const u32 = (value: number) => {
  const bytes = new Uint8Array(4);

  new DataView(bytes.buffer).setUint32(0, value);

  return bytes;
};

const u64 = (value: bigint) => {
  const bytes = new Uint8Array(8);

  new DataView(bytes.buffer).setBigUint64(0, value);

  return bytes;
};

const concat = (...parts: ReadonlyArray<Uint8Array>) =>
  new Uint8Array(parts.flatMap((part) => [...part]));

const scU32 = (value: number) => concat(u32(SCV_U32), u32(value));

const scU64 = (value: bigint) => concat(u32(SCV_U64), u64(value));

const scSymbol = (symbol: string) => {
  const text = new TextEncoder().encode(symbol);
  const padding = new Uint8Array((4 - (text.length % 4)) % 4);

  return concat(u32(SCV_SYMBOL), u32(text.length), text, padding);
};

const scVec = (...items: ReadonlyArray<Uint8Array>) =>
  concat(u32(SCV_VEC), u32(1), u32(items.length), ...items);

const scAddress = (strkey: string) => {
  const { version, payload } = decodeStrkey(strkey);

  if (version === ACCOUNT_VERSION) {
    return concat(u32(ADDRESS_ACCOUNT), u32(PUBLIC_KEY_ED25519), payload);
  }

  if (version === CONTRACT_VERSION) {
    return concat(u32(ADDRESS_CONTRACT), payload);
  }

  throw new RangeError("not an account or contract address");
};

export interface RoundTerms {
  readonly resolver: string;
  readonly provider: string;
  readonly start: bigint;
  readonly feeBps: number;
}

export const rulesHash = (terms: RoundTerms) =>
  hex(
    sha256(
      scVec(
        scSymbol(QUESTION),
        concat(u32(SCV_ADDRESS), scAddress(terms.resolver)),
        scU64(terms.start),
        scU64(terms.start + ROUND_LENGTH),
        concat(u32(SCV_ADDRESS), scAddress(terms.provider)),
        scU32(terms.feeBps),
      ),
    ),
  );

const roundSalt = (start: bigint) =>
  sha256(scVec(scSymbol(MARKET_SALT), scU64(start)));

export const marketAddress = (
  networkPassphrase: string,
  factory: string,
  start: bigint,
) => derivedMarket(networkPassphrase, factory, roundSalt(start));

export const fixtureMarket = (factory: string, id: number) =>
  derivedMarket(TESTNET_PASSPHRASE, factory, sha256(scU32(id)));

const derivedMarket = (
  networkPassphrase: string,
  factory: string,
  salt: Uint8Array,
) =>
  encodeStrkey(
    CONTRACT_VERSION,
    sha256(
      u32(ENVELOPE_TYPE_CONTRACT_ID),
      sha256(new TextEncoder().encode(networkPassphrase)),
      u32(CONTRACT_ID_FROM_ADDRESS),
      scAddress(factory),
      salt,
    ),
  );

export const instanceKeyXdr = (contract: string) =>
  Buffer.from(
    concat(
      u32(LEDGER_ENTRY_CONTRACT_DATA),
      scAddress(contract),
      u32(SCV_LEDGER_KEY_CONTRACT_INSTANCE),
      u32(DURABILITY_PERSISTENT),
    ),
  ).toString("base64");
