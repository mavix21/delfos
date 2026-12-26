import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

import { ReleaseFileError } from "../release-errors.ts";
import { ContractId } from "../release-schema.ts";

export const Attempt = Schema.Struct({
  factory: ContractId,
  start: Schema.Int,
  transaction: Schema.String,
  xdr: Schema.String,
});

export type Attempt = typeof Attempt.Type;

export class Attempts extends Context.Service<
  Attempts,
  {
    read(
      start: number,
      factory: ContractId,
    ): Effect.Effect<Attempt | null, ReleaseFileError>;
    record(attempt: Attempt): Effect.Effect<void, ReleaseFileError>;
    forget(
      start: number,
      factory: ContractId,
    ): Effect.Effect<void, ReleaseFileError>;
  }
>()("@delfos/contracts/Attempts") {
  static readonly directory = (directory: string) => {
    const path = (start: number, factory: ContractId) =>
      join(directory, `${factory}-${start}.json`);

    const access = <A>(target: string, operation: () => Promise<A>) =>
      Effect.tryPromise({
        try: operation,
        catch: () => new ReleaseFileError({ path: target }),
      });

    return Layer.succeed(
      Attempts,
      Attempts.of({
        read: (start, factory) => {
          const target = path(start, factory);

          return Effect.gen(function* () {
            const json = yield* access(target, () =>
              readFile(target, "utf8").catch((error: NodeJS.ErrnoException) => {
                if (error.code === "ENOENT") return null;

                throw error;
              }),
            );

            if (json === null) return null;

            const invalid = new ReleaseFileError({ path: target });

            const attempt = yield* Schema.decodeEffect(
              Schema.fromJsonString(Attempt),
            )(json).pipe(Effect.mapError(() => invalid));

            if (attempt.start !== start || attempt.factory !== factory)
              return yield* invalid;

            return attempt;
          });
        },
        record: (attempt) => {
          const target = path(attempt.start, attempt.factory);
          const staged = join(directory, `.${randomUUID()}.tmp`);

          return access(target, async () => {
            await mkdir(directory, { recursive: true });
            await writeFile(staged, JSON.stringify(attempt), { flag: "wx" });
            await rename(staged, target);
          }).pipe(
            Effect.ensuring(Effect.promise(() => rm(staged, { force: true }))),
          );
        },
        forget: (start, factory) => {
          const target = path(start, factory);

          return access(target, () => rm(target, { force: true }));
        },
      }),
    );
  };
}
