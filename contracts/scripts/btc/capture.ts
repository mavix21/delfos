import { Effect, Schema } from "effect";

import { MISSING_FIXING } from "../house/chain.ts";
import type { ContractId } from "../release-schema.ts";
import { openGridTimes, reflectorPrice } from "./feeds.ts";
import { read, simulate } from "./stellar.ts";
import { withinLimits, type Limits } from "./settings.ts";

const isRecorded = (resolver: ContractId, at: number) =>
  read(resolver, Schema.Json, ["fixing", "--t", String(at)]).pipe(
    Effect.as(true),
    Effect.catchTag("StellarCliError", (error) =>
      error.detail.includes(MISSING_FIXING)
        ? Effect.succeed(false)
        : Effect.fail(error),
    ),
  );

export const liveCapture = Effect.fn("liveCapture")(function* (
  resolver: ContractId,
  limits: Limits,
) {
  const { times } = yield* openGridTimes;

  for (const at of times) {
    if ((yield* reflectorPrice(at))?.timestamp !== at) continue;

    if (yield* isRecorded(resolver, at)) continue;

    const simulated = yield* simulate(resolver, ["fix", "--t", String(at)]);
    const { read_only, read_write } = simulated.footprint;

    const usage = {
      instructions: simulated.instructions,
      footprint_entries: read_only.length + read_write.length,
      write_entries: read_write.length,
      disk_read_bytes: simulated.disk_read_bytes,
      write_bytes: simulated.write_bytes,
    };

    yield* withinLimits("live capture", usage, limits);

    return { at, ...usage, resource_fee_stroops: simulated.resource_fee };
  }

  return null;
});
