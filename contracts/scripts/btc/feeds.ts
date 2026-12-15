import { isDeepStrictEqual } from "node:util";

import { Effect, Schema } from "effect";

import { ContractId, Digest, TESTNET_FLAGS } from "../release-schema.ts";
import { FeedMismatch } from "./errors.ts";
import { TestnetRpc } from "./rpc.ts";
import { decodeOutput, read } from "./stellar.ts";
import type { ResolverPins } from "./schema.ts";

export const PINNED_FEEDS: ResolverPins = {
  reflector: ContractId.make(
    "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  ),
  redstone: ContractId.make(
    "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L",
  ),
  chainlink: ContractId.make(
    "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4",
  ),
  chainlink_feed: Digest.make(
    "01a0b4d920000332000000000000000000000000000000000000000000000000",
  ),
  reflector_decimals: 14,
  redstone_decimals: 8,
  chainlink_decimals: 18,
};

export const GRID = 300;
const NORMALIZED_DECIMALS = 18;
const BTC = JSON.stringify({ Other: "BTC" });
const CAPTURE_GRACE = 900;
const PLAUSIBLE_AGE = 7 * 24 * 60 * 60;
const CLOCK_SKEW = 300;

const udt = (name: string) => ({ udt: { name } });
const option = (value: Schema.Json) => ({ option: { value_type: value } });

const result = (ok: Schema.Json, error: Schema.Json) => ({
  result: { ok_type: ok, error_type: error },
});

const field = (name: string, type: Schema.Json) => ({ name, type });
const dataId = field("data_id", { bytes_n: { n: 32 } });

interface Expected {
  readonly functions: ReadonlyArray<{
    readonly name: string;
    readonly inputs: ReadonlyArray<ReturnType<typeof field>>;
    readonly outputs: ReadonlyArray<Schema.Json>;
  }>;
  readonly structs: ReadonlyArray<{
    readonly name: string;
    readonly fields: ReadonlyArray<ReturnType<typeof field>>;
  }>;
  readonly unions: ReadonlyArray<{
    readonly name: string;
    readonly cases: ReadonlyArray<Schema.Json>;
  }>;
}

const INTERFACES = {
  reflector: {
    functions: [
      { name: "base", inputs: [], outputs: [udt("Asset")] },
      { name: "decimals", inputs: [], outputs: ["u32"] },
      { name: "resolution", inputs: [], outputs: ["u32"] },
      {
        name: "price",
        inputs: [field("asset", udt("Asset")), field("timestamp", "u64")],
        outputs: [option(udt("PriceData"))],
      },
    ],
    structs: [
      {
        name: "PriceData",
        fields: [field("price", "i128"), field("timestamp", "u64")],
      },
    ],
    unions: [
      {
        name: "Asset",
        cases: [
          { tuple_v0: { name: "Stellar", type: ["address"] } },
          { tuple_v0: { name: "Other", type: ["symbol"] } },
        ],
      },
    ],
  },
  redstone: {
    functions: [
      {
        name: "read_price_data",
        inputs: [],
        outputs: [result(udt("PriceData"), "error")],
      },
      { name: "decimals", inputs: [], outputs: ["u64"] },
    ],
    structs: [
      {
        name: "PriceData",
        fields: [
          field("package_timestamp", "u64"),
          field("price", "u256"),
          field("write_timestamp", "u64"),
        ],
      },
    ],
    unions: [],
  },
  chainlink: {
    functions: [
      {
        name: "latest_round",
        inputs: [dataId, field("decimals", "u32")],
        outputs: [result(udt("Round"), udt("ProxyReadError"))],
      },
    ],
    structs: [
      {
        name: "Round",
        fields: [
          field("answer", "i256"),
          field("round_id", "u64"),
          field("timestamp", "u64"),
        ],
      },
    ],
    unions: [],
  },
} satisfies Record<string, Expected>;

const Field = Schema.Struct({ name: Schema.String, type: Schema.Json });

const Case = Schema.Struct({
  tuple_v0: Schema.optionalKey(
    Schema.Struct({
      name: Schema.String,
      type: Schema.Array(Schema.Json),
    }),
  ),
  void_v0: Schema.optionalKey(Schema.Struct({ name: Schema.String })),
});

const Specification = Schema.Array(
  Schema.Struct({
    function_v0: Schema.optionalKey(
      Schema.Struct({
        name: Schema.String,
        inputs: Schema.Array(Field),
        outputs: Schema.Array(Schema.Json),
      }),
    ),
    udt_struct_v0: Schema.optionalKey(
      Schema.Struct({ name: Schema.String, fields: Schema.Array(Field) }),
    ),
    udt_union_v0: Schema.optionalKey(
      Schema.Struct({ name: Schema.String, cases: Schema.Array(Case) }),
    ),
  }),
);

const matchInterface = Effect.fn("matchInterface")(function* (
  feed: keyof typeof INTERFACES,
) {
  const specification = yield* decodeOutput(Specification, [
    "contract",
    "info",
    "interface",
    "--id",
    PINNED_FEEDS[feed],
    "--output",
    "json",
    ...TESTNET_FLAGS,
  ]);

  const expected: Expected = INTERFACES[feed];

  for (const wanted of expected.functions) {
    const live = specification.find(
      (entry) => entry.function_v0?.name === wanted.name,
    )?.function_v0;

    if (!isDeepStrictEqual(live, wanted)) {
      return yield* new FeedMismatch({ feed, field: `${wanted.name}()` });
    }
  }

  for (const wanted of expected.structs) {
    const live = specification.find(
      (entry) => entry.udt_struct_v0?.name === wanted.name,
    )?.udt_struct_v0;

    if (!isDeepStrictEqual(live, wanted)) {
      return yield* new FeedMismatch({ feed, field: wanted.name });
    }
  }

  for (const wanted of expected.unions) {
    const live = specification.find(
      (entry) => entry.udt_union_v0?.name === wanted.name,
    )?.udt_union_v0;

    if (!isDeepStrictEqual(live, wanted)) {
      return yield* new FeedMismatch({ feed, field: wanted.name });
    }
  }
});

const expectValue = Effect.fn("expectValue")(function* (
  feed: keyof typeof INTERFACES,
  call: ReadonlyArray<string>,
  wanted: Schema.Json,
) {
  const live = yield* read(PINNED_FEEDS[feed], Schema.Json, call);

  if (!isDeepStrictEqual(live, wanted)) {
    return yield* new FeedMismatch({ feed, field: `${call[0]}` });
  }
});

export const reflectorPriceCall = (at: number) => [
  "price",
  "--asset",
  BTC,
  "--timestamp",
  String(at),
];

export const chainlinkRoundCall = [
  "latest_round",
  "--data_id",
  PINNED_FEEDS.chainlink_feed,
  "--decimals",
  String(PINNED_FEEDS.chainlink_decimals),
];

const ReflectorPrice = Schema.NullOr(
  Schema.Struct({ price: Schema.BigIntFromString, timestamp: Schema.Int }),
);

export const reflectorPrice = (at: number) =>
  read(PINNED_FEEDS.reflector, ReflectorPrice, reflectorPriceCall(at));

export const openGridTimes = Effect.gen(function* () {
  const rpc = yield* TestnetRpc;
  const { closeTime } = yield* rpc.latestLedger;
  const newest = closeTime - (closeTime % GRID);

  return {
    now: closeTime,
    times: Array.from(
      { length: CAPTURE_GRACE / GRID },
      (_, index) => newest - index * GRID,
    ),
  };
});

const newestPrice = Effect.gen(function* () {
  const { now, times } = yield* openGridTimes;

  for (const at of times) {
    const recorded = yield* reflectorPrice(at);

    if (recorded !== null) return { now, at, recorded };
  }

  return yield* new FeedMismatch({
    feed: "reflector",
    field: "a BTC price inside the capture window",
  });
});

const normalized = (raw: bigint, decimals: number) =>
  raw * 10n ** BigInt(NORMALIZED_DECIMALS - decimals);

const matchUnits = Effect.gen(function* () {
  const { now, at, recorded } = yield* newestPrice;

  const redstone = yield* read(
    PINNED_FEEDS.redstone,
    Schema.Struct({
      price: Schema.BigIntFromString,
      package_timestamp: Schema.Int,
    }),
    ["read_price_data"],
  );

  const chainlink = yield* read(
    PINNED_FEEDS.chainlink,
    Schema.Struct({ answer: Schema.BigIntFromString, timestamp: Schema.Int }),
    chainlinkRoundCall,
  );

  const plausible = (seconds: number) =>
    seconds > now - PLAUSIBLE_AGE && seconds <= now + CLOCK_SKEW;

  const primary = normalized(recorded.price, PINNED_FEEDS.reflector_decimals);

  const comparable = (price: bigint) =>
    price > 0n && price * 2n > primary && primary * 2n > price;

  if (recorded.timestamp !== at) {
    return yield* new FeedMismatch({
      feed: "reflector",
      field: "timestamp units",
    });
  }

  if (!plausible(redstone.package_timestamp / 1000)) {
    return yield* new FeedMismatch({
      feed: "redstone",
      field: "timestamp units",
    });
  }

  if (!plausible(chainlink.timestamp)) {
    return yield* new FeedMismatch({
      feed: "chainlink",
      field: "timestamp units",
    });
  }

  if (!comparable(normalized(redstone.price, PINNED_FEEDS.redstone_decimals))) {
    return yield* new FeedMismatch({ feed: "redstone", field: "price units" });
  }

  if (
    !comparable(normalized(chainlink.answer, PINNED_FEEDS.chainlink_decimals))
  ) {
    return yield* new FeedMismatch({ feed: "chainlink", field: "price units" });
  }

  return at;
});

export const gateFeeds = Effect.gen(function* () {
  yield* matchInterface("reflector");
  yield* matchInterface("redstone");
  yield* matchInterface("chainlink");

  yield* expectValue("reflector", ["base"], { Other: "USD" });
  yield* expectValue("reflector", ["resolution"], GRID);
  yield* expectValue(
    "reflector",
    ["decimals"],
    PINNED_FEEDS.reflector_decimals,
  );
  yield* expectValue("redstone", ["decimals"], PINNED_FEEDS.redstone_decimals);
  yield* expectValue("redstone", ["feed_id"], "BTC");

  const feedArgument = ["--data_id", PINNED_FEEDS.chainlink_feed];

  yield* expectValue("chainlink", ["description", ...feedArgument], "BTC/USD");
  yield* expectValue(
    "chainlink",
    ["decimals", ...feedArgument],
    PINNED_FEEDS.chainlink_decimals,
  );

  const retention = yield* read(
    PINNED_FEEDS.reflector,
    Schema.NullOr(Schema.Int),
    ["history_retention_period"],
  );

  if (retention === null || retention < CAPTURE_GRACE) {
    return yield* new FeedMismatch({
      feed: "reflector",
      field: "history_retention_period",
    });
  }

  return yield* matchUnits;
});
