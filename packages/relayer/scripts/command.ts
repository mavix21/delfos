import { Console, Effect } from "effect";

export const runCommand = (command: Effect.Effect<void, Error>, prefix = "") =>
  Effect.runPromise(
    command.pipe(
      Effect.catch(({ message }) =>
        Console.error(prefix + message).pipe(
          Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
        ),
      ),
    ),
  );
