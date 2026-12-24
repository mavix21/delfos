import { resolve } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

export const STELLAR_CLI_VERSION = "30.0.1";

export class StellarCliError extends Schema.TaggedError<StellarCliError>()(
  "StellarCliError",
  { command: Schema.String, detail: Schema.String },
) {
  override get message() {
    return `stellar ${this.command} failed: ${this.detail}`;
  }
}

export class StellarCli extends Context.Service<
  StellarCli,
  {
    run(
      args: ReadonlyArray<string>,
      input?: string,
    ): Effect.Effect<string, StellarCliError>;
  }
>()("@delfos/contracts/StellarCli") {
  static readonly layer = Layer.succeed(
    StellarCli,
    StellarCli.of({
      run: (args, input) => {
        const command = args.slice(0, 3).join(" ");

        return Effect.tryPromise({
          try: async (signal) => {
            const child = Bun.spawn(["stellar", ...args], {
              cwd: resolve(import.meta.dirname, ".."),
              stdin:
                input === undefined
                  ? "ignore"
                  : new TextEncoder().encode(input),
              stdout: "pipe",
              stderr: "pipe",
              signal,
            });

            const [stdout, stderr] = await Promise.all([
              new Response(child.stdout).text(),
              new Response(child.stderr).text(),
            ]);

            return { stdout, stderr, exitCode: await child.exited };
          },
          catch: (cause) =>
            new StellarCliError({ command, detail: String(cause) }),
        }).pipe(
          Effect.filterOrFail(
            ({ exitCode }) => exitCode === 0,
            ({ stderr }) =>
              new StellarCliError({ command, detail: stderr.trim() }),
          ),
          Effect.map(({ stdout }) => stdout.trim()),
        );
      },
    }),
  );
}
