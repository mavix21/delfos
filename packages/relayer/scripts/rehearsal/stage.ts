import { Ledger } from "@delfos/account/ledger";
import { LOCAL_RELYING_PARTY, verifyRelease } from "@delfos/account/release";
import { Keypair } from "@stellar/stellar-sdk";
import { Effect, Layer, Ref } from "effect";

import { SponsorshipGate } from "../../src/gate/gate.ts";
import { readSettings, type WorkerEnv } from "../../src/gate/settings.ts";
import { DAILY_FEE_CEILING, Journal } from "../../src/journal.ts";
import { SponsorQueue } from "../../src/sponsor-queue.ts";
import { createDatabase } from "../../src/test/database.ts";
import { restock } from "../restock.ts";
import { ensureAccount } from "../testnet-accounts.ts";
import { passed } from "./report.ts";

export const ORIGIN = "http://localhost:5173";

export const openStage = Effect.fn("openStage")(function* () {
  const sponsor = Keypair.random();
  const treasury = Keypair.random();

  yield* Effect.forEach(
    [sponsor, treasury],
    (payer) => ensureAccount(payer.publicKey()),
    { concurrency: "unbounded" },
  );

  yield* restock(treasury);

  const database = yield* Effect.acquireRelease(
    createDatabase(),
    ({ drop }) => drop,
  );

  const env: WorkerEnv = {
    DATABASE_URL: database.url,
    SPONSOR_SECRET: sponsor.secret(),
    TREASURY_SECRET: treasury.secret(),
    ENVELOPE_KEY: Buffer.from(
      crypto.getRandomValues(new Uint8Array(32)),
    ).toString("base64"),
    RELYING_PARTY_ID: LOCAL_RELYING_PARTY,
  };

  const { release } = yield* readSettings(env, true);

  yield* verifyRelease(release);
  yield* passed("the live network matches the pinned account release", {
    accountCode: release.accountWasmHash,
    verifier: release.verifier.address,
    verifierCode: release.verifier.wasmHash,
    sponsor: release.sponsor,
    treasury: treasury.publicKey(),
  });

  const beforeNextSend = yield* Ref.make<Effect.Effect<void>>(Effect.void);

  const ledger = Layer.effect(
    Ledger,
    Effect.map(Ledger, (testnet) =>
      Ledger.of({
        ...testnet,
        send: (transaction) =>
          Ref.getAndSet(beforeNextSend, Effect.void).pipe(
            Effect.flatten,
            Effect.andThen(testnet.send(transaction)),
          ),
      }),
    ),
  ).pipe(Layer.provide(Ledger.testnet));

  const connection = database.connection();

  return {
    release,
    treasury,
    gate: new SponsorshipGate({ ledger, acceptsLocalhost: true }),
    env,
    connection,
    beforeNextSend: (work: Effect.Effect<void>) =>
      Ref.set(beforeNextSend, work),
    shared: Layer.merge(
      Journal.layer(DAILY_FEE_CEILING),
      SponsorQueue.layer,
    ).pipe(Layer.provide(connection)),
  };
});

export type Stage = Effect.Success<ReturnType<typeof openStage>>;
