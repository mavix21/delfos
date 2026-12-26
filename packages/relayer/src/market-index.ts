import { Effect } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

export const marketIndex = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`
    create table btc_index (
      factory text primary key,
      first_ledger integer not null,
      through_ledger integer not null
    )
  `;

  yield* sql`
    create table btc_round (
      market text primary key,
      factory text not null references btc_index,
      start bigint not null,
      cutoff bigint not null,
      listing jsonb not null,
      transaction_hash text not null,
      unique (factory, start)
    )
  `;

  yield* sql`
    create table market_event (
      id text collate "C" primary key,
      market text not null references btc_round,
      ledger integer not null,
      closed_at text not null,
      transaction_hash text not null,
      kind text not null,
      owner text,
      yes_delta numeric(39,0) not null,
      no_delta numeric(39,0) not null,
      probability_bps integer,
      details jsonb not null
    )
  `;

  yield* sql`create index market_timeline on market_event (market, id)`;
  yield* sql`create index owner_history on market_event (owner, id) where owner is not null`;
  yield* sql`create unique index round_result on market_event (market) where kind = 'finalized'`;
});
