import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

import { temporaryDirectory } from "../release-files.ts";
import { ContractId } from "../release-schema.ts";
import { RehearsalFailed } from "./errors.ts";
import { ResolverPins } from "./schema.ts";

export const RESOURCES = [
  "instructions",
  "memory_bytes",
  "disk_read_entries",
  "footprint_entries",
  "write_entries",
  "disk_read_bytes",
  "write_bytes",
  "event_bytes",
] as const;

const Usage = Schema.Struct({
  instructions: Schema.Int,
  memory_bytes: Schema.Int,
  disk_read_entries: Schema.Int,
  footprint_entries: Schema.Int,
  write_entries: Schema.Int,
  disk_read_bytes: Schema.Int,
  write_bytes: Schema.Int,
  event_bytes: Schema.Int,
  fee_stroops: Schema.Int,
});

export type Usage = typeof Usage.Type;

const Checks = Schema.Tuple([Schema.String, Schema.String]);

export const RehearsalReport = Schema.Struct({
  factory: ContractId,
  resolver: ContractId,
  pins: ResolverPins,
  opening_checks: Checks,
  closing_checks: Checks,
  resolution_result: Schema.String,
  capture: Usage,
  listing: Usage,
  resolution: Usage,
});

export type RehearsalReport = typeof RehearsalReport.Type;

export class Rehearsal extends Context.Service<
  Rehearsal,
  {
    run(input: Schema.Json): Effect.Effect<RehearsalReport, RehearsalFailed>;
  }
>()("@delfos/contracts/Rehearsal") {
  static readonly layer = Layer.succeed(
    Rehearsal,
    Rehearsal.of({
      run: (input) =>
        Effect.gen(function* () {
          const path = join(yield* temporaryDirectory, "rehearsal.json");

          const output = yield* Effect.tryPromise({
            try: async () => {
              await writeFile(path, JSON.stringify(input));

              const child = Bun.spawn(
                [
                  "cargo",
                  "run",
                  "--locked",
                  "--quiet",
                  "--package",
                  "factory",
                  "--example",
                  "rehearse_release",
                  "--",
                  path,
                ],
                {
                  cwd: resolve(import.meta.dirname, "../.."),
                  stdout: "pipe",
                  stderr: "pipe",
                },
              );

              const [stdout, stderr] = await Promise.all([
                new Response(child.stdout).text(),
                new Response(child.stderr).text(),
              ]);

              return { stdout, stderr, exitCode: await child.exited };
            },
            catch: (cause) => new RehearsalFailed({ detail: String(cause) }),
          });

          if (output.exitCode !== 0) {
            return yield* new RehearsalFailed({ detail: output.stderr.trim() });
          }

          return yield* Schema.decodeEffect(
            Schema.fromJsonString(RehearsalReport),
          )(output.stdout).pipe(
            Effect.mapError(
              () => new RehearsalFailed({ detail: "unreadable report" }),
            ),
          );
        }).pipe(
          Effect.scoped,
          Effect.catchTag("ReleaseFileError", (error) =>
            Effect.fail(new RehearsalFailed({ detail: error.message })),
          ),
        ),
    }),
  );
}
