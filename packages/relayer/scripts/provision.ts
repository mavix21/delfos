import { LOCAL_RELYING_PARTY } from "@delfos/account/release";
import { Keypair } from "@stellar/stellar-sdk";
import { Console, Effect, Redacted, Schema } from "effect";

import { databaseLayer, migrate } from "../src/database.ts";
import { EnvelopeKey } from "../src/envelope-vault.ts";
import { LOCAL_DATABASE, LOCAL_DATABASE_URL } from "../src/local-database.ts";
import {
  addMissingDevVars,
  DEV_VARS,
  type DevVars,
  readDevVars,
} from "./dev-vars.ts";
import { ensurePostgres } from "./local-postgres.ts";
import { ensureTestDollars } from "./restock.ts";
import { SetupFailed } from "./setup-failed.ts";
import { ensureAccount } from "./testnet-accounts.ts";

const ENVELOPE_KEY_BYTES = 32;

const invalidKey = (name: string, kind: string) =>
  new SetupFailed({
    problem: `${name} in ${DEV_VARS} is not a valid ${kind}. Remove that line and run setup again to create a new one.`,
  });

const POSTGRES_PROGRESS = {
  missing: "was created",
  stopped: "was started",
  running: "is running",
};

const report = (progress: string) => Console.log(`setup: ${progress}`);

const accountKeys = (present: DevVars, name: string) => {
  const secret = present.get(name);

  return secret === undefined
    ? Effect.sync(() => Keypair.random())
    : Effect.try({
        try: () => Keypair.fromSecret(secret),
        catch: () => invalidKey(name, "Stellar secret key"),
      });
};

const envelopeKey = (present: DevVars) => {
  const key = present.get("ENVELOPE_KEY");

  return key === undefined
    ? randomKey
    : Schema.decodeEffect(EnvelopeKey)(key).pipe(
        Effect.as(key),
        Effect.mapError(() => invalidKey("ENVELOPE_KEY", "32-byte base64 key")),
      );
};

const randomKey = Effect.sync(() =>
  Buffer.from(
    crypto.getRandomValues(new Uint8Array(ENVELOPE_KEY_BYTES)),
  ).toString("base64"),
);

const provisionDatabase = Effect.gen(function* () {
  const before = yield* ensurePostgres;

  yield* report(
    `${LOCAL_DATABASE.container} ${POSTGRES_PROGRESS[before]} on port ${LOCAL_DATABASE.port}.`,
  );

  const applied = yield* migrate.pipe(
    Effect.provide(databaseLayer(Redacted.make(LOCAL_DATABASE_URL))),
    Effect.mapError(
      (error) =>
        new SetupFailed({
          problem: `the migrations did not apply to ${LOCAL_DATABASE.container}: ${error.message}`,
        }),
    ),
  );

  yield* report(
    applied.length > 0
      ? `applied ${applied.map(([, name]) => name).join(", ")} to the local database.`
      : "the local database already has every migration.",
  );
});

const provisionAccounts = Effect.gen(function* () {
  const present = yield* readDevVars;
  const sponsor = yield* accountKeys(present, "SPONSOR_SECRET");
  const treasury = yield* accountKeys(present, "TREASURY_SECRET");

  if (sponsor.publicKey() === treasury.publicKey()) {
    return yield* new SetupFailed({
      problem: `SPONSOR_SECRET and TREASURY_SECRET in ${DEV_VARS} must be different accounts.`,
    });
  }

  const added = yield* addMissingDevVars(
    new Map([
      ["DATABASE_URL", LOCAL_DATABASE_URL],
      ["SPONSOR_SECRET", sponsor.secret()],
      ["TREASURY_SECRET", treasury.secret()],
      ["ENVELOPE_KEY", yield* envelopeKey(present)],
      ["RELYING_PARTY_ID", LOCAL_RELYING_PARTY],
    ]),
  );

  yield* report(
    added.length > 0
      ? `added ${added.join(", ")} to ${DEV_VARS}.`
      : `${DEV_VARS} already has every key.`,
  );

  yield* Effect.forEach(
    [
      { role: "sponsor", address: sponsor.publicKey() },
      { role: "treasury", address: treasury.publicKey() },
    ],
    ({ role, address }) =>
      ensureAccount(address).pipe(
        Effect.flatMap((funded) =>
          report(
            `the ${role} ${address} ${funded ? "was funded by Friendbot" : "is open on testnet"}.`,
          ),
        ),
      ),
  );

  yield* ensureTestDollars(treasury).pipe(
    Effect.flatMap((bought) =>
      report(
        bought
          ? "the treasury bought test USDC for its payouts."
          : "the treasury holds test USDC for its payouts.",
      ),
    ),
    Effect.catch(({ message }) =>
      report(
        `warning: ${message} The treasury cannot pay credits until a later setup run stocks it.`,
      ),
    ),
  );
});

await Effect.runPromise(
  provisionDatabase.pipe(
    Effect.andThen(provisionAccounts),
    Effect.catch((error) =>
      Console.error(`setup: ${error.message}`).pipe(
        Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
      ),
    ),
  ),
);
