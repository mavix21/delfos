import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { ContractId, SignerAlias } from "../release-schema.ts";
import { StellarCli, StellarCliError } from "../stellar-cli.ts";
import { HouseChain } from "./chain.ts";

const HOUSE = SignerAlias.make("house");
const READER = SignerAlias.make("reader");
const FACTORY = ContractId.make(`C${"A".repeat(55)}`);

const ENVELOPE = JSON.stringify({
  tx: {
    tx: {
      source_account: `G${"A".repeat(55)}`,
      fee: 100,
      seq_num: "1",
      cond: "none",
      memo: "none",
      operations: [
        {
          source_account: null,
          body: { invoke_host_function: { host_function: {}, auth: [] } },
        },
      ],
      ext: "v0",
    },
    signatures: [],
  },
});

const refused = (command: string) =>
  Effect.fail(new StellarCliError({ command, detail: "missing argument" }));

const simulationSources: Array<string> = [];

const cli = Layer.succeed(
  StellarCli,
  StellarCli.of({
    run: (args) => {
      const command = args.slice(0, 2).join(" ");

      if (command === "tx simulate") {
        const flag = args.indexOf("--source-account");

        if (flag === -1) return refused(command);

        simulationSources.push(args[flag + 1] ?? "");
      }

      if (command === "xdr decode") return Effect.succeed(ENVELOPE);

      return Effect.succeed(command === "tx fetch" ? "" : "envelope");
    },
  }),
);

const house = HouseChain.cli(READER).pipe(Layer.provide(cli));

it.effect("reads a transaction the network does not know as missing", () =>
  Effect.gen(function* () {
    const chain = yield* HouseChain;

    assert.strictEqual(yield* chain.status("ab".repeat(32)), "missing");
  }).pipe(Effect.provide(house)),
);

it.effect("simulates the listing on behalf of the account that pays it", () =>
  Effect.gen(function* () {
    const chain = yield* HouseChain;

    yield* chain.prepare({
      contract: FACTORY,
      signer: HOUSE,
      call: ["list_round", "--start", "300", "--amount", "1"],
    });

    assert.deepStrictEqual(simulationSources, [HOUSE]);
  }).pipe(Effect.provide(house)),
);
