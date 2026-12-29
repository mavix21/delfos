import { databaseLayer } from "@delfos/relayer/database";
import { Config, Console, Effect, Fiber, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

const LOCK_NAME = "delfos-keeper";
const CHECK_EVERY = "5 seconds";
const LONGEST_CHECK = "5 seconds";
const LONGEST_CLEANUP_MS = 2000;
const LOST_HOLDER_STOPS_WITHIN = "20 seconds";

export class SigningLockLost extends Schema.TaggedError<SigningLockLost>()(
  "SigningLockLost",
  {},
) {
  override get message() {
    return "The signing lock was lost, so this keeper stops.";
  }
}

interface HeldLock<E, R> {
  readonly check: Effect.Effect<unknown, E, R>;
  readonly onLost: Effect.Effect<void>;
}

export const whileLockHeld = Effect.fn("whileLockHeld")(function* <
  A,
  E,
  R,
  CheckError,
  CheckServices,
>(
  { check, onLost }: HeldLock<CheckError, CheckServices>,
  work: Effect.Effect<A, E, R>,
) {
  const watch = check.pipe(
    Effect.forkDetach,
    Effect.flatMap(Fiber.join),
    Effect.timeout(LONGEST_CHECK),
    Effect.mapError(() => new SigningLockLost()),
    Effect.tapError(() => onLost),
    Effect.andThen(Effect.sleep(CHECK_EVERY)),
    Effect.forever,
  );

  return yield* Effect.raceFirst(
    Effect.sleep(LOST_HOLDER_STOPS_WITHIN).pipe(Effect.andThen(work)),
    watch,
  );
});

const exitAfterCleanup = Effect.sync(() => {
  setTimeout(() => process.exit(1), LONGEST_CLEANUP_MS);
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
          whileLockHeld(
            { check: sql`select 1`, onLost: exitAfterCleanup },
            work,
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(databaseLayer(url)));
});
