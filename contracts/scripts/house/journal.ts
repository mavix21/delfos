import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

import { ReleaseFileError } from "../release-errors.ts";

export const Attempt = Schema.Struct({
  start: Schema.Int,
  transaction: Schema.String,
  xdr: Schema.String,
});

export type Attempt = typeof Attempt.Type;

export class Attempts extends Context.Service<
  Attempts,
  {
    read(start: number): Effect.Effect<Attempt | null, ReleaseFileError>;
    record(attempt: Attempt): Effect.Effect<void, ReleaseFileError>;
    forget(start: number): Effect.Effect<void, ReleaseFileError>;
  }
>()("@delfos/contracts/Attempts") {
  static readonly directory = (directory: string) => {
    const path = (start: number) => join(directory, `${start}.json`);

    const access = <A>(target: string, operation: () => Promise<A>) =>
      Effect.tryPromise({
        try: operation,
        catch: () => new ReleaseFileError({ path: target }),
      });

    return Layer.succeed(
      Attempts,
      Attempts.of({
        read: (start) =>
          access(path(start), () =>
            readFile(path(start), "utf8").catch(
              (error: NodeJS.ErrnoException) => {
                if (error.code === "ENOENT") return null;

                throw error;
              },
            ),
          ).pipe(
            Effect.flatMap((json) =>
              json === null
                ? Effect.succeed(null)
                : Schema.decodeEffect(Schema.fromJsonString(Attempt))(
                    json,
                  ).pipe(
                    Effect.mapError(
                      () => new ReleaseFileError({ path: path(start) }),
                    ),
                  ),
            ),
          ),
        record: (attempt) => {
          const staged = join(
            directory,
            `.${attempt.start}.${randomUUID()}.tmp`,
          );

          return access(path(attempt.start), async () => {
            await mkdir(directory, { recursive: true });
            await writeFile(staged, JSON.stringify(attempt), { flag: "wx" });
            await rename(staged, path(attempt.start));
          }).pipe(
            Effect.ensuring(Effect.promise(() => rm(staged, { force: true }))),
          );
        },
        forget: (start) =>
          access(path(start), () => rm(path(start), { force: true })),
      }),
    );
  };
}
