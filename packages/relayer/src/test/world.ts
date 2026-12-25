import { setTimeout } from "node:timers/promises";

import { Ledger } from "@delfos/account/ledger";
import type { SubmissionRequest } from "@delfos/account/sponsored-operation";
import { fakeFetch, type Landed } from "@delfos/account/test/fake-rpc";
import {
  INCLUSION_FEE,
  read,
  RESOURCE_FEE,
  SEQUENCE,
  submissionConfig,
  submissionWorld,
  treasuryKeys,
} from "@delfos/account/test/submissions";
import { NOW, sponsorKeys } from "@delfos/account/test/trades";
import { assert } from "@effect/vitest";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { Effect, Layer, Logger, Redacted, References, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";

import {
  Relayer,
  type RelayerConfig,
  type SponsorshipRequest,
} from "../relayer.ts";
import { DAILY_FEE_CEILING } from "../journal.ts";
import { createDatabase, type TestDatabase } from "./database.ts";

export const CHARGED = 3_210n;

export const PROPOSED_FEE = BigInt(INCLUSION_FEE + RESOURCE_FEE);

export const request = (
  submission: typeof SubmissionRequest.Encoded,
): SponsorshipRequest => ({ requestId: crypto.randomUUID(), submission });

const Call = Schema.fromJsonString(Schema.Struct({ method: Schema.String }));

export const settings: RelayerConfig = {
  submission: submissionConfig,
  keys: {
    sponsor: Redacted.make(sponsorKeys.secret()),
    treasury: Redacted.make(treasuryKeys.secret()),
  },
  envelopeKey: Redacted.make(
    xdr.encodeBytes(new Uint8Array(32).fill(3), "base64"),
  ),
  dailyFeeBudget: DAILY_FEE_CEILING,
};

interface Halt {
  readonly when: "before" | "after";
  readonly reached: PromiseWithResolvers<void>;
  readonly resumed: PromiseWithResolvers<void>;
}

export function relayerWorld() {
  let database: TestDatabase;
  let chain = submissionWorld();
  const halts = new Map<string, Halt>();
  let answerMillis = 0;

  const pass = async (method: string, when: Halt["when"]) => {
    const halt = halts.get(method);

    if (halt?.when !== when) return;

    halts.delete(method);
    halt.reached.resolve();
    await halt.resumed.promise;
  };

  beforeAll(async () => {
    database = await Effect.runPromise(createDatabase());
  });

  afterAll(() => Effect.runPromise(database.drop));

  beforeEach(async () => {
    chain = submissionWorld();
    halts.clear();
    answerMillis = 0;

    const answer = fakeFetch(chain);

    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      if (!init?.body) return answer(url, init);

      const { method } = Schema.decodeUnknownSync(Call)(init.body);

      if (answerMillis > 0) await setTimeout(answerMillis);

      await pass(method, "before");

      const response = await answer(url, init);

      await pass(method, "after");

      return response;
    });

    await Effect.runPromise(
      query(
        (sql) =>
          sql`truncate payer_claim, fee_budget, sponsored_request, sponsored_envelope, capability_pause, sponsor_queue, registration_challenge, passkey_owner, funding_job, sign_in_challenge`,
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const query = <A>(run: (sql: SqlClient) => Effect.Effect<A, object>) =>
    Effect.suspend(() =>
      SqlClient.pipe(
        Effect.flatMap(run),
        Effect.provide(database.connection()),
        Effect.orDie,
      ),
    );

  const record = (
    envelope: string,
    status: Landed["status"],
    charged: bigint,
  ) => {
    chain.landed.set(
      xdr.encodeBytes(read(envelope).transaction.hash(), "hex"),
      { status, envelope, charged },
    );
  };

  const land = (
    envelope: string,
    status: Landed["status"] = "SUCCESS",
    charged = CHARGED,
  ) => {
    const { transaction } = read(envelope);
    const applied = chain.sequences.get(transaction.source) ?? 0n;

    assert.strictEqual(BigInt(transaction.sequence), applied + 1n);
    assert.deepStrictEqual(
      transaction.signatures.map(({ signature }) =>
        Keypair.fromPublicKey(transaction.source).verify(
          transaction.hash(),
          signature.toBytes(),
        ),
      ),
      [true],
    );

    chain.sequences.set(transaction.source, applied + 1n);
    record(envelope, status, charged);
  };

  return {
    get chain() {
      return chain;
    },
    get lastSent() {
      const envelope = chain.sent.at(-1);

      assert(envelope !== undefined);

      return envelope;
    },
    get lastHash() {
      return xdr.encodeBytes(read(this.lastSent).transaction.hash(), "hex");
    },
    get databaseUrl() {
      return database.url;
    },
    query,
    land,
    proveCharge: (envelope: string) => record(envelope, "SUCCESS", CHARGED),
    halt: (method: string, when: Halt["when"]) => {
      const halt = {
        when,
        reached: Promise.withResolvers<void>(),
        resumed: Promise.withResolvers<void>(),
      };

      halts.set(method, halt);

      return {
        reached: Effect.promise(() => halt.reached.promise),
        resume: Effect.sync(() => halt.resumed.resolve()),
      };
    },
    slowNetwork: (millis: number) => {
      answerMillis = millis;
    },
    startClock: TestClock.setTime(Number(NOW) * 1_000),
    expireClaims: query(
      (sql) => sql`update payer_claim set held_until = 'epoch'`,
    ),
    relayer: <A, E>(
      use: (relayer: Relayer["Service"]) => Effect.Effect<A, E>,
      overrides: Partial<RelayerConfig> = {},
    ) =>
      Effect.suspend(() =>
        Relayer.pipe(
          Effect.flatMap(use),
          Effect.provide(
            Relayer.layer({ ...settings, ...overrides }).pipe(
              Layer.provide([Ledger.testnet, database.connection()]),
            ),
          ),
        ),
      ),
  };
}

export const logsDuring = <A, E>(work: Effect.Effect<A, E>) => {
  const logs: Array<typeof References.CurrentLogAnnotations.Service> = [];

  const collector = Logger.make(({ fiber }) => {
    logs.push(fiber.getRef(References.CurrentLogAnnotations));
  });

  return work.pipe(
    Effect.provide(Logger.layer([collector])),
    Effect.map((value) => ({ value, logs })),
  );
};

export { SEQUENCE };
