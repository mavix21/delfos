import { ContractId } from "@delfos/account/release";
import { RESOLVER } from "@delfos/account/round";
import { BTC_FACTORY, eventPlan } from "@delfos/account/trade";
import { type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Array, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import {
  EventId,
  EventFinalized,
  Finalized,
  Listed,
  MarketEvent,
  json,
  observation,
  project,
} from "./events.ts";
import { HistoryGap, retained, scan, ScanFailed } from "./scan.ts";

type ContractEvent = Pick<
  rpc.Api.EventResponse,
  | "id"
  | "ledger"
  | "ledgerClosedAt"
  | "txHash"
  | "topic"
  | "value"
  | "contractId"
>;

const widestWindow = 1500;
const narrowerWindows = [300, 60];
const Market = Schema.Struct({ market: ContractId, factory: ContractId });
const Checkpoint = Schema.Struct({ through: Schema.Int });

const Stamp = Schema.Struct({
  id: EventId,
  ledger: Schema.Int,
  ledgerClosedAt: Schema.NonEmptyString,
  txHash: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});

const native = (event: ContractEvent) =>
  event.topic.map((value) => scValToNative(value));

const listingsIn = Effect.fn("listingsIn")(function* (
  events: ReadonlyArray<ContractEvent>,
) {
  const listings = [];

  for (const event of events) {
    const factory = event.contractId?.contractId();

    if (factory !== BTC_FACTORY && factory !== eventPlan.factory) continue;

    const [kind, market, start] = native(event);

    const {
      data: { listing },
      market: address,
      start: gridTime,
    } = yield* Schema.decodeEffect(Listed)({
      kind,
      market,
      start,
      data: scValToNative(event.value),
    });

    const { txHash } = yield* Schema.decodeEffect(Stamp)(event);

    if (
      gridTime !== listing.start ||
      "rules" in listing !== (factory === eventPlan.factory)
    )
      return yield* new ScanFailed({ start: event.ledger });

    listings.push({
      market: address,
      factory,
      start: gridTime,
      cutoff:
        "rules" in listing ? listing.rules.fixture.kickoff : listing.cutoff,
      transaction_hash: txHash,
      listing: json({
        ...listing,
        rules_hash: xdr.encodeBytes(listing.rules_hash, "hex"),
      }),
    });
  }

  return listings;
});

const decodeEvent = Effect.fn("decodeEvent")(function* (
  event: ContractEvent,
  markets: ReadonlyMap<string, string>,
) {
  const contract = event.contractId?.contractId();

  const resolver = contract === RESOLVER || contract === eventPlan.resolver;

  if (!contract || (!resolver && !markets.has(contract))) return null;

  const [kind, account] = native(event);

  if (resolver && kind !== "finalized") return null;

  const { id, ledger, ledgerClosedAt, txHash } =
    yield* Schema.decodeEffect(Stamp)(event);

  const stamp = {
    id,
    ledger,
    closed_at: ledgerClosedAt,
    transaction_hash: txHash,
  };

  const data = scValToNative(event.value);

  if (resolver) {
    const market = yield* Schema.decodeUnknownEffect(ContractId)(account);

    if (
      markets.get(market) !==
      (contract === RESOLVER ? BTC_FACTORY : eventPlan.factory)
    )
      return null;

    const { result, reason } =
      contract === RESOLVER
        ? yield* Schema.decodeUnknownEffect(Finalized)(data)
        : yield* Schema.decodeUnknownEffect(EventFinalized)(data);

    return {
      ...stamp,
      market,
      kind: "finalized",
      ...observation,
      details: json({ result: result[0], reason: reason[0] }),
    };
  }

  const decoded = yield* Schema.decodeEffect(MarketEvent)({
    kind,
    account,
    data,
  });

  const change = project(decoded);

  return {
    ...stamp,
    market: contract,
    kind: decoded.kind,
    ...change,
    details: json(change.details),
  };
});

export const record = Effect.fn("record")(
  function* (
    start: number,
    through: number,
    events: ReadonlyArray<ContractEvent>,
  ) {
    const sql = yield* SqlClient;
    const listings = yield* listingsIn(events);

    yield* sql`
      insert into btc_index (factory, first_ledger, through_ledger)
      values (${BTC_FACTORY}, ${start}, ${through}), (${eventPlan.factory}, ${start}, ${through}) on conflict do nothing
    `;

    if (Array.isArrayNonEmpty(listings))
      yield* sql`insert into listed_market ${sql.insert(listings)} on conflict (market) do nothing`;

    let count = 0;

    for (const batch of Array.chunksOf(events, 1000)) {
      const candidates = batch.flatMap((event) => {
        const contract = event.contractId?.contractId();

        if (contract === RESOLVER || contract === eventPlan.resolver)
          return [String(native(event)[1])];

        return contract ? [contract] : [];
      });

      const registered = yield* sql`
        select market,factory from listed_market
        where factory in (${BTC_FACTORY},${eventPlan.factory}) and ${sql.in("market", [...new Set(candidates)])}
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Market))));

      const markets = new Map<string, string>(
        registered.map((row) => [row.market, row.factory]),
      );

      const changes = [];

      for (const event of batch) {
        const change = yield* decodeEvent(event, markets);

        if (change) changes.push(change);
      }

      if (Array.isArrayNonEmpty(changes))
        yield* sql`insert into market_event ${sql.insert(changes)} on conflict (id) do nothing`;

      count += changes.length;
    }

    yield* sql`
      update btc_index set through_ledger = greatest(through_ledger, ${through})
      where factory in (${BTC_FACTORY},${eventPlan.factory})
    `;

    return {
      start,
      through,
      listings: listings.length,
      events: count,
    };
  },
  (effect) => Effect.flatMap(SqlClient, (sql) => sql.withTransaction(effect)),
);

export const advance = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const { oldestLedger, latestLedger } = yield* retained;

  const [checkpoint] =
    yield* sql`select through_ledger as through from btc_index where factory=${BTC_FACTORY}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Checkpoint))),
    );

  const start = checkpoint ? checkpoint.through + 1 : oldestLedger;

  if (start < oldestLedger)
    return yield* new HistoryGap({ next: start, oldest: oldestLedger });

  if (start > latestLedger) return null;

  const scanWindow = (windowSize: number) => {
    const through = Math.min(start + windowSize - 1, latestLedger);

    return Effect.map(scan(start, through), (events) => ({ through, events }));
  };

  const { through, events } = yield* narrowerWindows
    .filter((windowSize) => start + windowSize - 1 < latestLedger)
    .reduce(
      (attempt, windowSize) =>
        attempt.pipe(
          Effect.catchTag("ScanFailed", () => scanWindow(windowSize)),
        ),
      scanWindow(widestWindow),
    );

  return yield* record(start, through, events);
});
