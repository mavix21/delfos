import { Context, Effect, Layer, type Schema } from "effect";

import type { RpcUnavailable } from "../btc/errors.ts";
import { gateFeeds } from "../btc/feeds.ts";
import { instanceWasm } from "../btc/ledger.ts";
import { lifetimes, RENEW_BELOW_LEDGERS } from "../btc/lifetimes.ts";
import { TestnetRpc } from "../btc/rpc.ts";
import type { Manifest } from "../btc/schema.ts";
import type { ContractId } from "../release-schema.ts";
import { StellarCli, type StellarCliError } from "../stellar-cli.ts";

export interface ReleaseHealth {
  readonly feed_problem: string | null;
  readonly changed_feeds: ReadonlyArray<ContractId>;
  readonly renew: ReadonlyArray<{
    readonly name: string;
    readonly remaining: number;
  }>;
}

export class ReleaseWatch extends Context.Service<
  ReleaseWatch,
  {
    readonly inspect: Effect.Effect<
      ReleaseHealth,
      StellarCliError | RpcUnavailable | Schema.SchemaError
    >;
  }
>()("@delfos/contracts/ReleaseWatch") {
  static readonly testnet = (manifest: Manifest) =>
    Layer.effect(
      ReleaseWatch,
      Effect.gen(function* () {
        const testnet = yield* Effect.context<StellarCli | TestnetRpc>();

        const inspect = Effect.gen(function* () {
          const feedProblem = yield* gateFeeds.pipe(
            Effect.as(null),
            Effect.catchTag("FeedMismatch", ({ message }) =>
              Effect.succeed(message),
            ),
          );

          const live = yield* Effect.forEach(
            manifest.dependencies,
            ({ contract, wasm }) =>
              instanceWasm(contract).pipe(
                Effect.map((found) => ({
                  contract,
                  unchanged: found.deployed && found.wasm === wasm,
                })),
              ),
          );

          const shared = yield* lifetimes(manifest);

          return {
            feed_problem: feedProblem,
            changed_feeds: live
              .filter(({ unchanged }) => !unchanged)
              .map(({ contract }) => contract),
            renew: shared
              .filter(({ remaining }) => remaining < RENEW_BELOW_LEDGERS)
              .map(({ name, remaining }) => ({ name, remaining })),
          };
        });

        return ReleaseWatch.of({
          inspect: inspect.pipe(Effect.provideContext(testnet)),
        });
      }),
    );
}
