import { assert, it } from "@effect/vitest";

import { marketAddress, rulesHash, TESTNET_PASSPHRASE } from "./identity.ts";

const START = 1_800_000_000n;

it("derives the Market and rules hash the factory lists for a start", () => {
  assert.strictEqual(
    marketAddress(
      TESTNET_PASSPHRASE,
      "CBU3SSEHZVGZDQDQDMVI3JFBSGAOHPUY3SQTW6ROLDPC2LYSRV562VZF",
      START,
    ),
    "CADKQHB53UAQMOMGKEW23JJOSYFIMJIGMQRLWWSWBS3GZ46REB4J6DIG",
  );
  assert.strictEqual(
    rulesHash({
      resolver: "CCB5NJ32SJYUFHHEZUMJSJECPLWJ3LPIVSDKYGC67BOGY3TY2LCELHL6",
      provider: "GAV4FAALGMLOACJAT76XK7NLDHGPBLUEXR5OSBSU4HUBOEWSOD3FH6AH",
      start: START,
      feeBps: 200,
    }),
    "ad16d26926f737ffb265ac0cd5730c8c2d77b96518145616bb9a873b9c3ea758",
  );
});
