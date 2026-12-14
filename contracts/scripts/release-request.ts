import { parseArgs } from "node:util";

import { Effect, Schema } from "effect";

import { InvalidRequest } from "./release-errors.ts";
import { ReleaseRequest } from "./release-schema.ts";

export const USAGE =
  "deploy:testnet --mode create|verify --source <alias> --rules <path> --cutoff <unix seconds> --salt <64 hex characters>";

export const parseRequest = Effect.fn("parseRequest")(function* (
  args: ReadonlyArray<string>,
) {
  const invalid = new InvalidRequest({ problem: `expected ${USAGE}` });

  const { values } = yield* Effect.try({
    try: () =>
      parseArgs({
        args: [...args],
        allowPositionals: false,
        options: {
          mode: { type: "string" },
          source: { type: "string" },
          rules: { type: "string" },
          cutoff: { type: "string" },
          salt: { type: "string" },
        },
      }),
    catch: () => invalid,
  });

  return yield* Schema.decodeUnknownEffect(ReleaseRequest)(values).pipe(
    Effect.mapError(() => invalid),
  );
});
