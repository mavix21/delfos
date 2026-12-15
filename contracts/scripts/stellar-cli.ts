import { resolve } from "node:path";

import { Context, Effect, Layer, Schema } from "effect";

export const STELLAR_CLI_VERSION = "30.0.1";

export class StellarCliError extends Schema.TaggedError<StellarCliError>()(
  "StellarCliError",
  { command: Schema.String },
) {
  override get message() {
    return `stellar ${this.command} failed`;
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
        const failure = new StellarCliError({
          command: args.slice(0, 3).join(" "),
        });

        return Effect.tryPromise({
          try: async () => {
            const child = Bun.spawn(["stellar", ...args], {
              cwd: resolve(import.meta.dirname, ".."),
              stdin:
                input === undefined
                  ? "ignore"
                  : new TextEncoder().encode(input),
              stdout: "pipe",
              stderr: "inherit",
            });

            const stdout = await new Response(child.stdout).text();

            return { stdout, exitCode: await child.exited };
          },
          catch: () => failure,
        }).pipe(
          Effect.filterOrFail(
            ({ exitCode }) => exitCode === 0,
            () => failure,
          ),
          Effect.map(({ stdout }) => stdout.trim()),
        );
      },
    }),
  );
}
