import { Schema } from "effect";

export class SetupFailed extends Schema.TaggedError<SetupFailed>()(
  "SetupFailed",
  { problem: Schema.String },
) {
  override get message() {
    return this.problem;
  }
}
