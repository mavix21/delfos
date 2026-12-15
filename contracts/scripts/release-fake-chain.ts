import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Layer } from "effect";

import { StellarCli, StellarCliError } from "./stellar-cli.ts";

export const PINNED_USDC =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const NETWORK =
  "--rpc-url https://soroban-testnet.stellar.org --network-passphrase Test SDF Network ; September 2015";

export interface Instance {
  readonly wasm: string;
  readonly config?: string;
}

export type Chain = Map<string, Instance>;

export interface Conditions {
  readonly usdc?: string;
  readonly interrupted?: boolean;
  readonly version?: string;
}

const marketId = (args: ReadonlyArray<string>) =>
  `C${createHash("sha256")
    .update(args.join(" "))
    .digest("hex")
    .replaceAll(/[0-9]/g, "A")
    .toUpperCase()
    .slice(0, 55)}`;

const after = (args: ReadonlyArray<string>, flag: string) =>
  args[args.indexOf(flag) + 1] ?? "";

export const fakeStellar = (
  root: string,
  chain: Chain,
  conditions: Conditions = {},
) => {
  const respond = async (args: ReadonlyArray<string>) => {
    const command = args.slice(0, 3).join(" ");

    if (command === "--version") {
      return `stellar ${conditions.version ?? "30.0.1"} (fixture)`;
    }

    if (command.startsWith("contract build")) return "";

    if (!args.join(" ").includes(NETWORK)) throw new Error("wrong network");

    if (command === "contract id asset") return conditions.usdc ?? PINNED_USDC;

    const identity = [after(args, "--source-account"), after(args, "--salt")];

    if (command === "contract id wasm") return marketId(identity);

    if (args[1] === "deploy") {
      const id = marketId(identity);

      if (chain.has(id)) throw new Error("the instance exists");

      chain.set(id, {
        wasm: await readFile(join(root, after(args, "--wasm")), "utf8"),
        config: JSON.stringify({
          cutoff: Number(after(args, "--cutoff")),
          resolver: null,
          rules_hash: after(args, "--rules-hash"),
          usdc: PINNED_USDC,
          provider: after(args, "--provider"),
          fee_bps: Number(after(args, "--fee-bps")),
        }),
      });

      if (conditions.interrupted) throw new Error("confirmation lost");

      return id;
    }

    const instance = chain.get(after(args, "--id"));

    if (!instance) throw new Error("not found");

    if (args[1] === "fetch") {
      await writeFile(after(args, "--out-file"), instance.wasm);

      return "";
    }

    if (!args.includes("--send=no")) throw new Error("would submit");

    if (instance.config === undefined) throw new Error("no such function");

    return instance.config;
  };

  return Layer.succeed(
    StellarCli,
    StellarCli.of({
      run: (args) =>
        Effect.tryPromise({
          try: () => respond(args),
          catch: () =>
            new StellarCliError({
              command: args.join(" "),
              detail: "refused by the fake chain",
            }),
        }),
    }),
  );
};
