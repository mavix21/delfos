import { assert, it } from "@effect/vitest";
import {
  Asset,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, beforeEach, vi } from "vitest";

import { buyLot, restock, RestockRefused } from "./restock.ts";

const TODAY = "2027-01-15T08:00:00Z";

const treasury = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(9));

const address = treasury.publicKey();

const hop = new Asset(
  "HOP",
  Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(8)).publicKey(),
);

const purchase = (cost: string, created_at = TODAY) => ({
  type: "path_payment_strict_receive",
  source_asset_type: "native",
  from: address,
  source_amount: cost,
  created_at,
});

const testnet = () => ({
  lumens: "1000.0000000",
  payments: [[purchase("49.0000000", "2027-01-14T23:59:59Z")]],
  offers: [
    { source_amount: "60.0000000", path: [] },
    {
      source_amount: "49.3360709",
      path: [{ asset_code: hop.getCode(), asset_issuer: hop.getIssuer() }],
    },
  ],
});

let world: ReturnType<typeof testnet>;
let submitted: Transaction["operations"];

const page = (records: ReadonlyArray<object>, next: string) =>
  Response.json({
    _links: { next: { href: next }, prev: { href: next } },
    _embedded: { records },
  });

beforeEach(() => {
  world = testnet();
  submitted = [];

  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);

    if (url.pathname === "/transactions") {
      const envelope = new URLSearchParams(String(init?.body)).get("tx") ?? "";

      submitted.push(
        ...TransactionBuilder.fromXdr(envelope, Networks.TESTNET).operations,
      );

      return Response.json({ hash: "00", successful: true });
    }

    if (url.pathname === "/paths/strict-receive") {
      return page(world.offers, url.href);
    }

    if (url.pathname.endsWith("/payments")) {
      const index = Number(url.searchParams.get("cursor") ?? 0);

      return page(
        world.payments[index] ?? [],
        `${url.origin}${url.pathname}?cursor=${index + 1}`,
      );
    }

    return Response.json({
      id: address,
      account_id: address,
      sequence: "1",
      data_attr: {},
      balances: [{ asset_type: "native", balance: world.lumens }],
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.effect("buys $100 for itself on the cheapest path", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(TODAY));
    yield* restock(treasury);

    const [, bought] = submitted;

    assert(bought?.type === "pathPaymentStrictReceive");
    assert.deepInclude(bought, {
      sendMax: "60.0000000",
      destination: address,
      destAmount: "100.0000000",
    });
    assert.deepStrictEqual(bought.path.map(String), [String(hop)]);
  }),
);

it.effect.each([
  { reason: "path" as const, change: () => ({ offers: [] }) },
  {
    reason: "price" as const,
    change: () => ({ offers: [{ source_amount: "60.0000001", path: [] }] }),
  },
  { reason: "reserve" as const, change: () => ({ lumens: "159.9999999" }) },
  {
    reason: "day" as const,
    change: () => ({
      payments: [[purchase("300.0000000")], [purchase("240.0000001")]],
    }),
  },
])("buys nothing when refused for its $reason", ({ reason, change }) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(TODAY));
    Object.assign(world, change());

    assert.deepStrictEqual(
      yield* Effect.flip(restock(treasury)),
      new RestockRefused({ buyer: "treasury", reason }),
    );
    assert.deepStrictEqual(submitted, []);
  }),
);

const house = (signed: (purchase: Transaction) => Transaction) => ({
  name: "house" as const,
  address,
  sign: (envelope: string) =>
    Effect.sync(() =>
      signed(new Transaction(envelope, Networks.TESTNET)).toXdr(),
    ),
});

it.effect("buys for the house above the treasury's price limit", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(TODAY));
    world.offers = [{ source_amount: "62.1488136", path: [] }];

    yield* buyLot(house((purchase) => purchase));

    const [, bought] = submitted;

    assert(bought?.type === "pathPaymentStrictReceive");
    assert.strictEqual(bought.sendMax, "80.0000000");
  }),
);

it.effect("sends nothing when the signer returns another purchase", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(TODAY));

    const another = house((purchase) =>
      TransactionBuilder.cloneFrom(purchase, { fee: "20000" }).build(),
    );

    const refused = yield* Effect.flip(buyLot(another));

    assert.strictEqual(refused._tag, "SetupFailed");
    assert.deepStrictEqual(submitted, []);
  }),
);
