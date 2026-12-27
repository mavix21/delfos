import { ContractId } from "@delfos/account/release";
import { payout, reader } from "@delfos/account/round";
import {
  BTC_FACTORY,
  eventPlan,
  quoteTrade,
  type TradeOrder,
} from "@delfos/account/trade";
import { Clock, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { type EventId, Fixture, type Owner } from "./events.ts";
import { Point, ProbabilityBps, roundFields, stamp } from "./responses.ts";

const pageSize = 50;

const storedFixture = Schema.toCodecJson(Fixture);
const storedMarket = { ...roundFields, fixture: Schema.NullOr(storedFixture) };

const Round = Schema.Struct({
  ...storedMarket,
  listing: Schema.JsonObject,
  listedBy: Schema.String,
});

const Entry = Schema.Struct({
  ...stamp,
  ...storedMarket,
  kind: Schema.Literals(["split", "merge", "bought", "sold", "redeemed"]),
  details: Schema.JsonObject,
});

const balance = Schema.BigIntFromString.check(
  Schema.isGreaterThanOrEqualToBigInt(0n),
);

const Position = Schema.Struct({ ...storedMarket, yes: balance, no: balance });

const columns = (sql: SqlClient) => sql`
  r.market, r.start, r.cutoff, r.listing->'rules'->'fixture' as fixture,
  case when f.id is not null then
    f.details || jsonb_build_object('transaction', f.transaction_hash, 'ledger', f.ledger)
  end as final
`;

const finalization = (sql: SqlClient) => sql`
  left join market_event f on f.market = r.market and f.kind = 'finalized'
`;

export const recent = Effect.gen(function* () {
  const sql = yield* SqlClient;
  const now = yield* Clock.currentTimeMillis;

  const rounds = yield* sql`
    select ${columns(sql)} from listed_market r ${finalization(sql)}
    where r.factory = ${BTC_FACTORY} and r.cutoff <= ${Math.floor(now / 1000)}
    order by r.start desc limit 12
  `.pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(roundFields))),
    ),
  );

  return { rounds };
});

const Match = Schema.Struct({
  ...roundFields,
  fixture: storedFixture,
  probabilityBps: Schema.NullOr(ProbabilityBps),
});

export const football = Effect.gen(function* () {
  const sql = yield* SqlClient;

  const matches = yield* sql`
    select ${columns(sql)}, (
      select p.probability_bps from market_event p
      where p.market = r.market and p.probability_bps is not null
      order by p.id desc limit 1
    ) as "probabilityBps"
    from listed_market r ${finalization(sql)}
    where r.factory=${eventPlan.factory}
    order by (f.id is null) desc, case when f.id is null then r.cutoff end, r.cutoff desc, r.market
    limit 50
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Match))));

  return { matches };
});

export const round = Effect.fn("round")(function* (
  market: typeof ContractId.Type,
) {
  const sql = yield* SqlClient;

  const [found] = yield* sql`
    select ${columns(sql)}, r.listing, r.transaction_hash as "listedBy"
    from listed_market r ${finalization(sql)}
    where r.factory in (${BTC_FACTORY},${eventPlan.factory}) and r.market = ${market}
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Round))));

  if (!found) return null;

  const now = yield* Clock.currentTimeMillis;

  return { ...found, phase: roundPhase(found, now) };
});

function roundPhase(
  { cutoff, final }: Pick<typeof Round.Type, "cutoff" | "final">,
  now: number,
) {
  if (final) return "final";

  return BigInt(now) >= cutoff * 1000n ? "pending" : "open";
}

export const chart = Effect.fn("chart")(function* (
  market: typeof ContractId.Type,
) {
  const found = yield* round(market);

  if (!found) return null;

  const sql = yield* SqlClient;

  const points = yield* sql`
    select id, ledger, closed_at as "closedAt", transaction_hash as transaction,
      probability_bps as "probabilityBps"
    from market_event
    where market = ${market} and probability_bps is not null
    order by id
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Point))));

  return { ...found, points };
});

export const history = Effect.fn("history")(function* (
  owner: typeof Owner.Type,
  before: typeof EventId.Type | null,
) {
  const sql = yield* SqlClient;

  const entries = yield* sql`
    select ${columns(sql)}, e.id, e.ledger, e.closed_at as "closedAt",
      e.transaction_hash as transaction, e.kind, e.details
    from market_event e join listed_market r on r.market = e.market
    ${finalization(sql)}
    where r.factory in (${BTC_FACTORY},${eventPlan.factory}) and e.owner = ${owner}
      ${before ? sql`and e.id < ${before}` : sql``}
    order by e.id desc limit ${pageSize + 1}
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Entry))));

  return {
    entries: entries.slice(0, pageSize),
    before: entries.length > pageSize ? entries[pageSize - 1]?.id : null,
  };
});

export const positions = Effect.fn("positions")(function* (
  owner: typeof Owner.Type,
) {
  const sql = yield* SqlClient;

  return yield* sql`
    select ${columns(sql)}, p.yes::text, p.no::text
    from (
      select market, sum(yes_delta) as yes, sum(no_delta) as no
      from market_event where owner = ${owner} group by market
    ) p join listed_market r on r.market = p.market
    ${finalization(sql)}
    where r.factory in (${BTC_FACTORY},${eventPlan.factory}) and (p.yes <> 0 or p.no <> 0)
    order by r.start desc
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Position))));
});

const cashOut = Effect.fn("cashOut")(function* (
  market: TradeOrder["market"],
  outcome: TradeOrder["outcome"],
  amount: bigint,
) {
  if (amount === 0n) return null;

  return yield* quoteTrade(reader, {
    action: "sell",
    market,
    outcome,
    amount,
  }).pipe(
    Effect.map(({ intent, fee }) => ({
      amount,
      usdcOut: intent.minOut,
      expiresAt: intent.expiresAt,
      fee,
    })),
    Effect.catchTag("TradeRejected", () => Effect.succeed(null)),
  );
});

export const portfolio = Effect.fn("portfolio")(function* (
  held: ReadonlyArray<typeof Position.Type>,
) {
  const now = yield* Clock.currentTimeMillis;

  const valued = yield* Effect.forEach(
    held,
    Effect.fn("position")(function* (position) {
      const { market, yes, no, final } = position;
      const phase = roundPhase(position, now);

      const quotes =
        phase === "open"
          ? yield* Effect.all(
              {
                Yes: cashOut(market, "Yes", yes),
                No: cashOut(market, "No", no),
              },
              { concurrency: 2 },
            )
          : null;

      return {
        ...position,
        phase,
        cashOut: quotes,
        payout: final ? payout(position, final.result) : null,
      };
    }),
  );

  return { positions: valued };
});
