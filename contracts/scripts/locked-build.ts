import { Effect, Schema } from "effect";

import { STELLAR_CLI_VERSION, StellarCli } from "./stellar-cli.ts";

export class StellarCliVersionError extends Schema.TaggedError<StellarCliVersionError>()(
  "StellarCliVersionError",
  { required: Schema.String, found: Schema.String },
) {
  override get message() {
    return `Stellar CLI ${this.required} is required, found ${this.found}`;
  }
}

export const lockedBuild = Effect.gen(function* () {
  const stellar = yield* StellarCli;
  const output = yield* stellar.run(["--version"]);
  const found = output.split(/\s+/)[1] ?? "unknown";

  if (found !== STELLAR_CLI_VERSION) {
    return yield* new StellarCliVersionError({
      required: STELLAR_CLI_VERSION,
      found,
    });
  }

  yield* stellar.run([
    "contract",
    "build",
    "--locked",
    "--package",
    "market",
    "--out-dir",
    "dist",
  ]);
});
