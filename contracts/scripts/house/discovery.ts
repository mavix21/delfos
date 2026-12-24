import { Effect } from "effect";

import { TestnetRpc } from "../btc/rpc.ts";
import { ContractId } from "../release-schema.ts";
import {
  instanceKeyXdr,
  marketAddress,
  TESTNET_PASSPHRASE,
} from "./identity.ts";
import { ReleaseDrift } from "./listing.ts";
import { ROUND_LENGTH } from "./terms.ts";

export const STARTS_PER_SEARCH = 200;
const SLOWEST_LEDGER_SECONDS = 6;

export interface ListedMarket {
  readonly start: number;
  readonly market: ContractId;
}

export const firstPossibleStart = Effect.fn("firstPossibleStart")(function* (
  factory: ContractId,
) {
  const rpc = yield* TestnetRpc;
  const { closeTime } = yield* rpc.latestLedger;

  const { latestLedger, entries } = yield* rpc.entries([
    instanceKeyXdr(factory),
  ]);

  const [instance] = entries;

  if (instance === undefined) {
    return yield* new ReleaseDrift({ field: "factory instance" });
  }

  const age =
    (latestLedger - instance.lastModifiedLedgerSeq) * SLOWEST_LEDGER_SECONDS;

  return Math.floor((closeTime - age) / ROUND_LENGTH) * ROUND_LENGTH;
});

export const listedMarkets = Effect.fn("listedMarkets")(function* (
  factory: ContractId,
  from: number,
  through: number,
) {
  const rpc = yield* TestnetRpc;
  const candidates: Array<ListedMarket & { readonly key: string }> = [];

  for (let start = from; start <= through; start += ROUND_LENGTH) {
    const market = ContractId.make(
      marketAddress(TESTNET_PASSPHRASE, factory, BigInt(start)),
    );

    candidates.push({ start, market, key: instanceKeyXdr(market) });
  }

  const { entries } = yield* rpc.entries(candidates.map(({ key }) => key));
  const deployed = new Set(entries.map(({ key }) => key));

  return candidates.flatMap(({ start, market, key }): Array<ListedMarket> =>
    deployed.has(key) ? [{ start, market }] : [],
  );
});
