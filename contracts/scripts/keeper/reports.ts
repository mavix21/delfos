import { Clock, Context, Data, type Duration, Effect, Layer } from "effect";

import type { Check, Finality } from "../house/chain.ts";
import type { ListingOutcome } from "../house/listing.ts";
import type { ContractId } from "../release-schema.ts";
import type { ReleaseHealth } from "./release-watch.ts";

export type Report = Data.TaggedEnum<{
  Captured: {
    readonly at: number;
    readonly redstone: Check;
    readonly chainlink: Check;
    readonly transaction: string | null;
  };
  CaptureMissed: { readonly at: number };
  Resolved: {
    readonly start: number;
    readonly market: ContractId;
    readonly result: Exclude<Finality, "Open">;
    readonly transaction: string | null;
  };
  PoolReturned: {
    readonly start: number;
    readonly market: ContractId;
    readonly transaction: string | null;
  };
  WinnerPaid: {
    readonly start: number;
    readonly market: ContractId;
    readonly owner: string;
    readonly transaction: string | null;
  };
  PayoutRefused: {
    readonly start: number;
    readonly market: ContractId;
    readonly owner: string;
    readonly problem: string;
  };
  Listing: { readonly start: number; readonly outcome: ListingOutcome };
  ListingPaused: { readonly start: number; readonly problem: string };
  Watched: ReleaseHealth;
  Retrying: { readonly task: string; readonly problem: string };
}>;

export const Report = Data.taggedEnum<Report>();

export class Reports extends Context.Service<
  Reports,
  { publish(report: Report): Effect.Effect<void> }
>()("@delfos/contracts/Reports") {
  static readonly stdout = Layer.succeed(
    Reports,
    Reports.of({
      publish: Effect.fn("publish")(function* (report) {
        const time = new Date(yield* Clock.currentTimeMillis).toISOString();

        process.stdout.write(`${JSON.stringify({ time, ...report })}\n`);
      }),
    }),
  );
}

const TASK_LIMIT = "45 seconds";

export const retryable = () => {
  const problems = new Map<string, string>();

  return <A, E extends { readonly message: string }, R>(
    task: string,
    work: Effect.Effect<A, E, R>,
    limit: Duration.Input = TASK_LIMIT,
  ) =>
    work.pipe(
      Effect.timeout(limit),
      Effect.tap(() => Effect.sync(() => problems.delete(task))),
      Effect.catch(({ message: problem }) =>
        Effect.gen(function* () {
          if (problems.get(task) === problem) return null;

          problems.set(task, problem);

          yield* (yield* Reports).publish(Report.Retrying({ task, problem }));

          return null;
        }),
      ),
    );
};
