import { Schema } from "effect";

export class RpcUnavailable extends Schema.TaggedError<RpcUnavailable>()(
  "RpcUnavailable",
  { method: Schema.String },
) {
  override get message() {
    return `The testnet RPC did not answer ${this.method}. This says nothing about the ledger`;
  }
}

export class FeedMismatch extends Schema.TaggedError<FeedMismatch>()(
  "FeedMismatch",
  { feed: Schema.String, field: Schema.String },
) {
  override get message() {
    return `The live ${this.feed} feed does not match the pinned client: ${this.field} differs`;
  }
}

export class RehearsalFailed extends Schema.TaggedError<RehearsalFailed>()(
  "RehearsalFailed",
  { detail: Schema.String },
) {
  override get message() {
    return `The rehearsal against live feed state failed: ${this.detail}`;
  }
}

export class LimitExceeded extends Schema.TaggedError<LimitExceeded>()(
  "LimitExceeded",
  {
    path: Schema.String,
    resource: Schema.String,
    used: Schema.Int,
    limit: Schema.Int,
  },
) {
  override get message() {
    return `The ${this.path} path uses ${this.used} ${this.resource}, above the limit of ${this.limit}`;
  }
}

export class ReleaseConflict extends Schema.TaggedError<ReleaseConflict>()(
  "ReleaseConflict",
  { field: Schema.String },
) {
  override get message() {
    return `The published manifest records another release: ${this.field} differs. Deployed markets still depend on it, so move it aside deliberately before releasing again`;
  }
}

export class ManifestMissing extends Schema.TaggedError<ManifestMissing>()(
  "ManifestMissing",
  { path: Schema.String },
) {
  override get message() {
    return `${this.path} has no BTC release manifest`;
  }
}

export class DeployUnconfirmed extends Schema.TaggedError<DeployUnconfirmed>()(
  "DeployUnconfirmed",
  { contract: Schema.String, detail: Schema.String },
) {
  override get message() {
    return `The deployment of ${this.contract} was not confirmed. Rerun the same command with the same salt, which verifies before it sends: ${this.detail}`;
  }
}

export class LifetimeTooShort extends Schema.TaggedError<LifetimeTooShort>()(
  "LifetimeTooShort",
  { entry: Schema.String, remaining: Schema.Int },
) {
  override get message() {
    return `The ${this.entry} has ${this.remaining} ledgers left. Run --mode renew`;
  }
}
