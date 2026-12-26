import { Effect } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { marketIndex } from "./market-index.ts";

const submissionJournal = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`
    create table payer_claim (
      network text not null,
      payer text not null,
      holder uuid not null,
      held_until timestamptz not null,
      primary key (network, payer)
    )
  `;

  yield* sql`
    create table fee_budget (
      network text primary key,
      paused_on date
    )
  `;

  yield* sql`
    create table sponsored_request (
      network text not null,
      account text not null,
      request_id uuid not null,
      intent_hash text not null,
      nonce bigint,
      created_at timestamptz not null default now(),
      primary key (network, account, request_id),
      unique (network, account, nonce)
    )
  `;

  yield* sql`
    create table sponsored_envelope (
      hash text primary key,
      position bigint generated always as identity,
      network text not null,
      account text not null,
      request_id uuid not null,
      purpose text not null check (purpose in ('Operation', 'Restore')),
      payer text not null,
      sequence bigint not null,
      fee bigint not null check (fee > 0),
      valid_until bigint not null,
      sealed bytea,
      outcome text check (outcome in ('Succeeded', 'Failed', 'Expired')),
      ledger integer,
      charged bigint check (charged > 0 and charged <= fee),
      charged_on date,
      foreign key (network, account, request_id)
        references sponsored_request (network, account, request_id),
      check ((charged is null) = (charged_on is null)),
      check ((ledger is null) = (outcome is null or outcome = 'Expired')),
      check (charged is null or ledger is not null),
      check (
        (sealed is null) = (charged is not null or outcome is not distinct from 'Expired')
      )
    )
  `;

  yield* sql`
    create unique index one_unsettled_envelope_per_payer
      on sponsored_envelope (network, payer)
      where outcome is null
  `;

  yield* sql`
    create unique index one_envelope_per_sequence
      on sponsored_envelope (network, payer, sequence)
      where outcome is distinct from 'Expired'
  `;

  yield* sql`
    create index envelopes_by_request
      on sponsored_envelope (network, account, request_id, position)
  `;

  yield* sql`
    create index outstanding_fees
      on sponsored_envelope (network, payer)
      where sealed is not null
  `;

  yield* sql`
    create index charged_fees on sponsored_envelope (network, charged_on)
  `;
});

const sharedCapacity = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`
    create table capability_pause (
      network text not null,
      capability text not null check (capability in ('sponsorship', 'funding')),
      paused_at timestamptz not null default now(),
      primary key (network, capability)
    )
  `;

  yield* sql`
    create table sponsor_queue (
      network text not null,
      account text not null,
      request_id uuid not null,
      position bigint generated always as identity,
      lane text not null check (lane in ('creation', 'trade')),
      joined_at timestamptz not null default now(),
      held_until timestamptz not null,
      primary key (network, account, request_id)
    )
  `;
});

const onboarding = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`
    create table registration_challenge (
      id uuid primary key,
      browser text not null,
      origin text not null,
      sponsor text not null,
      expires_at timestamptz not null,
      challenge text,
      user_handle bytea,
      attempts integer not null default 0
    )
  `;

  yield* sql`create index registration_expiry on registration_challenge (expires_at)`;

  yield* sql`
    create table passkey_owner (
      registration_id uuid primary key,
      browser text not null,
      rp text not null,
      network text not null,
      sponsor text not null,
      account text not null,
      user_handle bytea not null,
      credential_id bytea not null,
      public_key bytea not null,
      transaction_hash text,
      ledger integer,
      account_wasm_hash text,
      constructor_args_hash text,
      unique (rp, credential_id),
      unique (rp, user_handle),
      unique (network, account)
    )
  `;

  yield* sql`
    create table funding_job (
      network text not null,
      account text not null,
      request_id uuid not null unique,
      primary key (network, account),
      foreign key (network, account) references passkey_owner (network, account)
    )
  `;
});

const signIn = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`
    create table sign_in_challenge (
      challenge text primary key,
      browser text not null,
      origin text not null,
      expires_at timestamptz not null
    )
  `;

  yield* sql`create index sign_in_expiry on sign_in_challenge (expires_at)`;
});

const eventMarkets = Effect.gen(function* () {
  const sql = yield* SqlClient;
  yield* sql`alter table btc_round rename to listed_market`;
  yield* sql`alter table listed_market drop constraint btc_round_factory_start_key`;
  yield* sql`create unique index btc_start on listed_market (factory,start) where listing->>'question' = 'btc_higher_v1'`;
  yield* sql`create unique index fixture_id on listed_market (factory, (listing->'rules'->'fixture'->>'id')) where listing ? 'rules'`;
});

export const migrations = {
  "0001_submission_journal": submissionJournal,
  "0002_shared_capacity": sharedCapacity,
  "0003_onboarding": onboarding,
  "0004_sign_in": signIn,
  "0005_market_index": marketIndex,
  "0006_event_markets": eventMarkets,
};
