import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import fixture from "./fixtures/testnet-account.json" with { type: "json" };
import { AccountRelease } from "./release.ts";

const accepted = {
  accountWasmHash:
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  verifier: {
    address: fixture.verifier,
    wasmHash:
      "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76",
  },
  sponsor: fixture.sponsor,
  relyingPartyId: "sign.delfos.example",
  exclusiveRelyingPartyControl: true,
};

const gates = [
  {
    name: "the account code signs another digest",
    change: {
      accountWasmHash:
        "1b5f4534a76322da2ad7c745f6900857a6802b0ca79850c35a03561df997785a",
    },
  },
  {
    name: "exclusive control of the RP is not confirmed",
    change: { exclusiveRelyingPartyControl: false },
  },
  {
    name: "the sponsor is the Kit's public deployer",
    change: {
      sponsor: "GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N",
    },
  },
  {
    name: "the RP ID is an origin",
    change: { relyingPartyId: "https://sign.delfos.example" },
  },
];

describe("account release", () => {
  it.effect.each(gates)("is refused when $name", ({ change }) =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        Schema.decodeUnknownEffect(AccountRelease)({ ...accepted, ...change }),
      );

      assert.strictEqual(refusal._tag, "SchemaError");
    }),
  );
});
