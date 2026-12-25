import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Layer, Schema } from "effect";

import { ContractId, TESTNET_USDC } from "../release-schema.ts";
import { StellarCli, StellarCliError } from "../stellar-cli.ts";
import fixtures from "./fixtures/testnet.json" with { type: "json" };
import { RehearsalFailed } from "./errors.ts";
import { PINNED_FEEDS } from "./feeds.ts";
import { codeKey, executableRefKey, instanceKey } from "./ledger.ts";
import {
  Rehearsal,
  type RehearsalReport,
  type Usage,
} from "./rehearsal-service.ts";
import { TestnetRpc } from "./rpc.ts";

export const NOW = 1_800_000_000;
export const LEDGER = 5_000_000;
export const DEPLOYER = `G${"D".repeat(55)}`;
export const HOUSE = `G${"H".repeat(55)}`;
const PUBLISHED = NOW - 300;

const EVICTED_SLOT = {
  contract_data: {
    contract: PINNED_FEEDS.reflector,
    key: { u64: String((NOW - 600) * 1000) },
    durability: "temporary",
  },
};

const MIN_TTL = 120_960;
export const FEED_WASM = "fe".repeat(32);

const FEED_CONTRACTS: ReadonlyArray<string> = [
  PINNED_FEEDS.reflector,
  PINNED_FEEDS.redstone,
  PINNED_FEEDS.chainlink,
];

export interface Stored {
  value: Schema.Json;
  liveUntil: number;
}

export interface Testnet {
  readonly ledger: Map<string, Stored>;
  readonly sent: Array<string>;
  drifted: boolean;
  instructions: number;
  listingFee: number;
  interrupted: string | null;
  publishing: boolean;
  evicted: boolean;
}

const Args = Schema.Record(Schema.String, Schema.String);

const contractName = (seed: string) =>
  `C${[...seed]
    .map((character) => "ABCDEFGHIJKLMNOP"[Number.parseInt(character, 16)])
    .join("")
    .padEnd(55, "A")
    .slice(0, 55)}`;

const key = (value: Schema.Json) => JSON.stringify(value);
const toBase64 = (text: string) => Buffer.from(text).toString("base64");
const fromBase64 = (text: string) => Buffer.from(text, "base64").toString();

const instance = (wasm: string, config: Schema.Json) => ({
  contract_data: {
    val: { contract_instance: { executable: { wasm } } },
    config,
  },
});

const Configured = Schema.Struct({
  contract_data: Schema.Struct({
    val: Schema.Struct({
      contract_instance: Schema.Struct({
        executable: Schema.Struct({ wasm: Schema.String }),
      }),
    }),
    config: Schema.Json,
  }),
});

export const emptyTestnet = (): Testnet => {
  const ledger = new Map<string, Stored>();

  ledger.set(key({ account: { account_id: HOUSE } }), {
    value: {},
    liveUntil: LEDGER + MIN_TTL,
  });

  for (const contract of [
    PINNED_FEEDS.reflector,
    PINNED_FEEDS.redstone,
    PINNED_FEEDS.chainlink,
  ]) {
    ledger.set(key(instanceKey(contract)), {
      value: instance(FEED_WASM, null),
      liveUntil: LEDGER + MIN_TTL,
    });
  }

  ledger.set(key(EVICTED_SLOT), { value: {}, liveUntil: LEDGER + MIN_TTL });

  return {
    ledger,
    sent: [],
    drifted: false,
    instructions: 6_000_000,
    listingFee: 900_000,
    interrupted: null,
    publishing: false,
    evicted: false,
  };
};

const flags = (args: ReadonlyArray<string>) =>
  Schema.decodeUnknownSync(Args)(
    Object.fromEntries(
      args.flatMap((argument, index) =>
        argument.startsWith("--")
          ? [[argument.slice(2), args[index + 1] ?? ""]]
          : [],
      ),
    ),
  );

const RESOLVER_RULES = {
  ...PINNED_FEEDS,
  grid: 300,
  lookback: 300,
  band_bps: 150,
  opening_window: 90,
  capture_grace: 900,
};

const feedRead = (contract: string, call: ReadonlyArray<string>) => {
  const [name] = call;

  if (contract === PINNED_FEEDS.reflector) {
    if (name === "base") return { Other: "USD" };

    if (name === "resolution") return 300;

    if (name === "history_retention_period") return 86_400;

    if (name === "price") {
      const timestamp = Math.min(Number(call.at(-1)), PUBLISHED);

      return { price: "6500000000000000000", timestamp };
    }

    return 14;
  }

  if (contract === PINNED_FEEDS.redstone) {
    if (name === "feed_id") return "BTC";

    if (name === "read_price_data") {
      return {
        price: "6500000000000",
        package_timestamp: NOW * 1000,
        write_timestamp: NOW * 1000,
      };
    }

    return 8;
  }

  if (name === "description") return "BTC/USD";

  if (name === "latest_round") {
    return { answer: "65000000000000000000000", timestamp: NOW };
  }

  return 18;
};

const usage = (instructions: number, fee: number): Usage => ({
  instructions,
  memory_bytes: 5_000_000,
  disk_read_entries: 3,
  footprint_entries: 22,
  write_entries: 6,
  disk_read_bytes: 400,
  write_bytes: 1_000,
  event_bytes: 1_500,
  fee_stroops: fee,
});

export const fakeTestnet = (root: string, testnet: Testnet) => {
  const hashOf = async (path: string) => {
    const bytes = await readFile(join(root, path));
    const digest = await crypto.subtle.digest("SHA-256", bytes);

    return Buffer.from(digest).toString("hex");
  };

  const send = (label: string) => {
    if (testnet.interrupted === label) throw new Error("connection lost");

    testnet.sent.push(label);
  };

  const store = (at: Schema.Json, value: Schema.Json) => {
    testnet.ledger.set(key(at), { value, liveUntil: LEDGER + MIN_TTL });
  };

  const configured = (contract: string) => {
    const found = testnet.ledger.get(key(instanceKey(contract)));

    if (!found) throw new Error("no instance");

    return Schema.decodeUnknownSync(Configured)(found.value).contract_data;
  };

  const invoke = (args: ReadonlyArray<string>) => {
    const contract = flags(args)["id"] ?? "";
    const call = args.slice(args.indexOf("--") + 1);

    if (FEED_CONTRACTS.includes(contract)) return feedRead(contract, call);

    if (call[0] === "fixing") throw new Error("Error(Contract, #204)");

    return configured(contract).config;
  };

  const deploy = (args: ReadonlyArray<string>) => {
    const separator = args.indexOf("--");
    const options = flags(args.slice(0, separator));
    const constructor = flags(args.slice(separator + 1));
    const wasm = options["wasm-hash"] ?? "";
    const contract = contractName(options["salt"] ?? "");

    if (constructor["fee-bps"] !== undefined) {
      send("deploy factory");
      store(
        instanceKey(contract),
        instance(wasm, {
          provider: constructor["provider"] ?? "",
          resolver: constructor["resolver"] ?? "",
          resolver_hash: constructor["resolver-hash"] ?? "",
          market_hash: constructor["market-hash"] ?? "",
          fee_bps: Number(constructor["fee-bps"]),
        }),
      );
      store(executableRefKey(contract, "market_v1"), {
        contract_data: { val: { bytes: constructor["market-hash"] ?? "" } },
      });

      return contract;
    }

    send("deploy resolver");
    store(
      instanceKey(contract),
      instance(wasm, {
        ...RESOLVER_RULES,
        factory: constructor["factory"] ?? "",
        provider: constructor["provider"] ?? "",
        length: Number(constructor["length"]),
      }),
    );

    return contract;
  };

  const lifetime = (args: ReadonlyArray<string>) => {
    const options = flags(args);
    const contract = options["id"] ?? "";
    const hash = options["wasm-hash"];

    const target =
      hash !== undefined
        ? codeKey(hash)
        : options["key-xdr"] !== undefined
          ? executableRefKey(contract, "market_v1")
          : instanceKey(contract);

    const found = testnet.ledger.get(key(target));

    if (!found) throw new Error("no entry");

    if (args[1] === "extend" && found.liveUntil < LEDGER) {
      throw new Error("the entry is archived");
    }

    send(`contract ${args[1]}`);
    found.liveUntil =
      LEDGER + Number(options["ledgers-to-extend"] ?? String(MIN_TTL));

    return "";
  };

  const footprint = (contract: string) => {
    if (!FEED_CONTRACTS.includes(contract)) return [];

    return testnet.evicted && contract === PINNED_FEEDS.reflector
      ? [instanceKey(contract), EVICTED_SLOT]
      : [instanceKey(contract)];
  };

  const published = (keys: ReadonlyArray<string>) => {
    const reflector = toBase64(key(instanceKey(PINNED_FEEDS.reflector)));

    if (!testnet.publishing || !keys.includes(reflector)) return;

    testnet.publishing = false;
    testnet.evicted = true;
  };

  const respond = async (args: ReadonlyArray<string>, input = "") => {
    const command = args.slice(0, 3).join(" ");
    const [group, action] = args;

    if (command === "--version") return "stellar 30.0.1 (fixture)";

    if (command === "contract id asset") return TESTNET_USDC;

    if (command === "contract id wasm") {
      return contractName(flags(args)["salt"] ?? "");
    }

    if (command === "keys public-key deployer") return DEPLOYER;

    if (group === "xdr") {
      return action === "encode" ? toBase64(input) : fromBase64(input);
    }

    if (group === "network") return JSON.stringify(fixtures.settings);

    if (command === "contract info interface") {
      const contract = flags(args)["id"];

      const specifications = new Map<string, Schema.Json>([
        [String(PINNED_FEEDS.reflector), fixtures.specifications.reflector],
        [String(PINNED_FEEDS.redstone), fixtures.specifications.redstone],
        [String(PINNED_FEEDS.chainlink), fixtures.specifications.chainlink],
      ]);

      const json = JSON.stringify(specifications.get(contract ?? ""));

      return testnet.drifted ? json.replaceAll("u256", "i128") : json;
    }

    if (command === "contract build --locked") return "";

    if (command === "contract upload --wasm") {
      const hash = await hashOf(flags(args)["wasm"] ?? "");

      send("upload");
      store(codeKey(hash), {});

      return hash;
    }

    if (action === "deploy") return deploy(args);

    if (action === "extend" || action === "restore") return lifetime(args);

    if (group === "tx") {
      const [, contract = "", fixAt = ""] = input.split(":");

      if (Number(fixAt) > PUBLISHED) throw new Error("PrimaryUnavailable");

      const envelope = JSON.stringify({
        tx: {
          tx: {
            ext: {
              v1: {
                resources: {
                  footprint: {
                    read_only: footprint(contract),
                    read_write: [],
                  },
                  instructions: testnet.instructions,
                  disk_read_bytes: 0,
                  write_bytes: 200,
                },
                resource_fee: "40000",
              },
            },
          },
        },
      });

      return toBase64(envelope);
    }

    if (group === "ledger") {
      const found = configured(flags(args)["contract"] ?? "");

      return JSON.stringify({
        entries: [{ val: { contract_data: { val: found.val } } }],
      });
    }

    if (args.includes("--build-only")) {
      const fixAt = args.includes("fix") ? args.at(-1) : "";

      return `built:${flags(args)["id"] ?? ""}:${fixAt}`;
    }

    if (args.includes("--send=no")) return JSON.stringify(invoke(args));

    throw new Error(`unexpected ${command}`);
  };

  const cli = Layer.succeed(
    StellarCli,
    StellarCli.of({
      run: (args, input) =>
        Effect.tryPromise({
          try: () => respond(args, input),
          catch: (cause) =>
            new StellarCliError({
              command: args.slice(0, 3).join(" "),
              detail: String(cause),
            }),
        }),
    }),
  );

  const rpc = Layer.succeed(
    TestnetRpc,
    TestnetRpc.of({
      latestLedger: Effect.succeed({
        sequence: LEDGER,
        protocolVersion: 30,
        closeTime: NOW,
      }),
      entries: (keys) =>
        Effect.sync(() => published(keys)).pipe(
          Effect.as({
            latestLedger: LEDGER,
            entries: keys.flatMap((encoded) => {
              const found = testnet.ledger.get(fromBase64(encoded));

              return found
                ? [
                    {
                      key: encoded,
                      xdr: toBase64(JSON.stringify(found.value)),
                      lastModifiedLedgerSeq: LEDGER,
                      liveUntilLedgerSeq: found.liveUntil,
                    },
                  ]
                : [];
            }),
          }),
        ),
      eventsSince: () => Effect.die("A release reads no events"),
    }),
  );

  const rehearsal = Layer.succeed(
    Rehearsal,
    Rehearsal.of({
      run: (input) =>
        Schema.decodeUnknownEffect(
          Schema.Struct({
            entries: Schema.Array(Schema.Struct({ key: Schema.String })),
            release: Schema.Struct({
              factory_salt: Schema.String,
              resolver_salt: Schema.String,
            }),
          }),
        )(input).pipe(
          Effect.mapError(() => new RehearsalFailed({ detail: "bad input" })),
          Effect.filterOrFail(
            ({ entries }) =>
              !testnet.evicted ||
              entries.some(
                (entry) => entry.key === toBase64(key(EVICTED_SLOT)),
              ),
            () => new RehearsalFailed({ detail: "the price is missing" }),
          ),
          Effect.map(({ release }): RehearsalReport => ({
            factory: ContractId.make(contractName(release.factory_salt)),
            resolver: ContractId.make(contractName(release.resolver_salt)),
            pins: PINNED_FEEDS,
            opening_checks: ["Agreeing", "Stale"],
            closing_checks: ["Agreeing", "Stale"],
            resolution_result: "Yes",
            capture: usage(testnet.instructions, 200_000),
            listing: usage(testnet.instructions, testnet.listingFee),
            resolution: usage(testnet.instructions, 80_000),
          })),
        ),
    }),
  );

  return Layer.mergeAll(cli, rpc, rehearsal);
};
