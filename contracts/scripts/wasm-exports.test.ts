import { readFile } from "node:fs/promises";

import { assert, it } from "@effect/vitest";
import { Effect } from "effect";

const exportedFunctions = Effect.fn("exportedFunctions")(function* (
  contract: string,
) {
  const wasm = yield* Effect.promise(() =>
    readFile(new URL(`../dist/${contract}.wasm`, import.meta.url)),
  );

  const compiled = yield* Effect.promise(() => WebAssembly.compile(wasm));

  return WebAssembly.Module.exports(compiled)
    .filter((entry) => entry.kind === "function")
    .map((entry) => entry.name)
    .toSorted();
});

it.effect("the resolver Wasm exposes no entry point beyond its own", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* exportedFunctions("resolver"), [
      "__constructor",
      "bind",
      "config",
      "fix",
      "fixing",
      "resolve",
      "round",
    ]);
  }),
);

it.effect("the factory Wasm exposes no entry point beyond its own", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* exportedFunctions("factory"), [
      "__constructor",
      "config",
      "is_market",
      "list_round",
      "listing",
      "market_at",
    ]);
  }),
);
