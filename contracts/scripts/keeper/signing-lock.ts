import { databaseLayer } from "@delfos/relayer/database";
import { Config, Console, Effect } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

const LOCK_NAME = "delfos-keeper";
const CHECK_EVERY = "5 seconds";
const LONGEST_CHECK = "5 seconds";
const LOST_HOLDER_STOPS_WITHIN = "10 seconds";

const holdLock = Effect.gen(function* () {
  const sql = yield* SqlClient;

  return yield* Effect.forever(
    sql`select 1`.pipe(
      Effect.timeout(LONGEST_CHECK),
      Effect.andThen(Effect.sleep(CHECK_EVERY)),
    ),
  ).pipe(
    Effect.catch(() =>
      Console.error("The signing lock was lost, so this keeper stops.").pipe(
        Effect.andThen(Effect.sync(() => process.exit(1))),
      ),
    ),
  );
});

export const withSigningLock = Effect.fn("withSigningLock")(function* <A, E, R>(
  work: Effect.Effect<A, E, R>,
) {
  const url = yield* Config.Redacted("DATABASE_URL");

  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient;

    yield* Console.log("Waiting to be the only keeper that signs.");

    return yield* sql.withTransaction(
      sql`select pg_advisory_xact_lock(hashtext(${LOCK_NAME}))`.pipe(
        Effect.andThen(
          Effect.raceFirst(
            Effect.sleep(LOST_HOLDER_STOPS_WITHIN).pipe(Effect.andThen(work)),
            holdLock,
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(databaseLayer(url)));
});
