import { Console, Effect, Schema } from "effect";

export const reportFailure = (error: Error) =>
  Console.error(error.message).pipe(
    Effect.andThen(Effect.sync(() => (process.exitCode = 1))),
  );

export class InvalidRequest extends Schema.TaggedError<InvalidRequest>()(
  "InvalidRequest",
  { problem: Schema.String },
) {
  override get message() {
    return `Invalid release request: ${this.problem}`;
  }
}

export class InvalidRules extends Schema.TaggedError<InvalidRules>()(
  "InvalidRules",
  { problem: Schema.String },
) {
  override get message() {
    return `Invalid fixture rules: ${this.problem}`;
  }
}

export class CutoffPassed extends Schema.TaggedError<CutoffPassed>()(
  "CutoffPassed",
  { cutoff: Schema.Int },
) {
  override get message() {
    return `The cutoff ${this.cutoff} is not in the future`;
  }
}

export class NetworkMismatch extends Schema.TaggedError<NetworkMismatch>()(
  "NetworkMismatch",
  { asset: Schema.String },
) {
  override get message() {
    return `The network derives USDC as ${this.asset}, not the pinned asset`;
  }
}

export class DeploymentUnconfirmed extends Schema.TaggedError<DeploymentUnconfirmed>()(
  "DeploymentUnconfirmed",
  { market: Schema.String },
) {
  override get message() {
    return `Creation of ${this.market} was not confirmed. Run the same command with --mode verify before anything else and keep the same salt`;
  }
}

export class DeploymentUnreadable extends Schema.TaggedError<DeploymentUnreadable>()(
  "DeploymentUnreadable",
  { market: Schema.String },
) {
  override get message() {
    return `Could not read ${this.market}. This does not mean the ID is free`;
  }
}

export class DeploymentMismatch extends Schema.TaggedError<DeploymentMismatch>()(
  "DeploymentMismatch",
  { market: Schema.String, field: Schema.String },
) {
  override get message() {
    return `${this.market} does not match this release: ${this.field} differs`;
  }
}

export class ReleaseFileError extends Schema.TaggedError<ReleaseFileError>()(
  "ReleaseFileError",
  { path: Schema.String },
) {
  override get message() {
    return `Could not read or write ${this.path}`;
  }
}
