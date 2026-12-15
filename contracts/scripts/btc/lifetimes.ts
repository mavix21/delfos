import { Effect } from "effect";

import { TESTNET_FLAGS, type SignerAlias } from "../release-schema.ts";
import { LifetimeTooShort } from "./errors.ts";
import {
  codeKey,
  executableRefKey,
  instanceKey,
  ledgerState,
} from "./ledger.ts";
import { encodeXdr, run } from "./stellar.ts";
import type { Release } from "../house/terms.ts";

export const RENEW_BELOW_LEDGERS = 1_555_200;
export const MARKET_CODE_TAG = "market_v1";

const sharedEntries = Effect.fn("sharedEntries")(function* (release: Release) {
  const tag = yield* encodeXdr("ScVal", { executable_tag: MARKET_CODE_TAG });

  const instance = (name: string, contract: string) => ({
    name,
    key: instanceKey(contract),
    target: ["--id", contract],
  });

  const code = (name: string, hash: string) => ({
    name,
    key: codeKey(hash),
    target: ["--wasm-hash", hash],
  });

  return [
    instance("Factory instance", release.factory),
    code("Factory code", release.factory_wasm),
    instance("Resolver instance", release.resolver),
    code("Resolver code", release.resolver_wasm),
    code("Market code", release.market_wasm),
    {
      name: "Market executable reference",
      key: executableRefKey(release.factory, MARKET_CODE_TAG),
      target: ["--id", release.factory, "--key-xdr", tag],
    },
  ];
});

export const lifetimes = Effect.fn("lifetimes")(function* (release: Release) {
  const shared = yield* sharedEntries(release);
  const state = yield* ledgerState(shared.map(({ key }) => key));

  return shared.map(({ name, target }, index) => {
    const liveUntil = state.entries[index]?.liveUntil ?? null;

    return {
      name,
      target,
      live_until: liveUntil,
      remaining: liveUntil === null ? -1 : liveUntil - state.latestLedger,
    };
  });
});

export const requireLifetimes = Effect.fn("requireLifetimes")(function* (
  release: Release,
) {
  const current = yield* lifetimes(release);

  for (const { name, remaining } of current) {
    if (remaining < RENEW_BELOW_LEDGERS) {
      return yield* new LifetimeTooShort({ entry: name, remaining });
    }
  }

  return current.map(({ name, live_until, remaining }) => ({
    name,
    live_until,
    remaining,
  }));
});

export const renewLifetimes = Effect.fn("renewLifetimes")(function* (
  release: Release,
  source: SignerAlias,
  maxEntryTtl: number,
) {
  const signed = ["--source-account", source, ...TESTNET_FLAGS];

  for (const entry of yield* lifetimes(release)) {
    if (entry.remaining <= 0) {
      yield* run(["contract", "restore", ...entry.target, ...signed]);
    }
  }

  for (const entry of yield* lifetimes(release)) {
    if (entry.remaining < RENEW_BELOW_LEDGERS) {
      yield* run([
        "contract",
        "extend",
        ...entry.target,
        "--ledgers-to-extend",
        String(maxEntryTtl - 1),
        ...signed,
      ]);
    }
  }

  return yield* requireLifetimes(release);
});
