import { appendFileSync, chmodSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

import { Effect } from "effect";

const OWNER_ONLY = 0o600;

const path = resolve(import.meta.dirname, "../../../apps/web/.dev.vars");

export const DEV_VARS = "apps/web/.dev.vars";

export type DevVars = ReadonlyMap<string, string | undefined>;

export const readDevVars = Effect.sync(
  (): DevVars => new Map(Object.entries(parseEnv(contents()))),
);

export const addMissingDevVars = (wanted: ReadonlyMap<string, string>) =>
  Effect.sync(() => {
    const present = parseEnv(contents());

    const missing = [...wanted].filter(([name]) => !(name in present));

    if (missing.length > 0) {
      const separator = /(^|\n)$/.test(contents()) ? "" : "\n";

      const lines = missing.map(([name, value]) => `${name}=${value}\n`);

      appendFileSync(path, separator + lines.join(""), { mode: OWNER_ONLY });
    }

    chmodSync(path, OWNER_ONLY);

    return missing.map(([name]) => name);
  });

function contents() {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}
