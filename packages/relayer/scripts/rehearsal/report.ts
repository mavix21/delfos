import { Console, Effect, Schema } from "effect";

const STROOPS_PER_XLM = 10_000_000;

export class RehearsalFailed extends Schema.TaggedError<RehearsalFailed>()(
  "RehearsalFailed",
  { check: Schema.String, found: Schema.String },
) {
  override get message() {
    return `${this.check}: found ${this.found}`;
  }
}

export const passed = (check: string, facts: Record<string, Schema.Json>) =>
  Console.log(JSON.stringify({ state: "passed", check, ...facts }));

export const measured = (check: string, facts: Record<string, Schema.Json>) =>
  Console.log(JSON.stringify({ state: "measured", check, ...facts }));

export const leftOpen = (check: string, reason: string) =>
  Console.log(JSON.stringify({ state: "open", check, reason }));

export const requireThat = (check: string, holds: boolean, found: string) =>
  holds ? Effect.void : Effect.fail(new RehearsalFailed({ check, found }));

export const xlm = (stroops: bigint) => Number(stroops) / STROOPS_PER_XLM;
