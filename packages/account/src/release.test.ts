import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import fixture from "./fixtures/testnet-account.json" with { type: "json" };
import { AccountRelease, isRelyingPartyOrigin } from "./release.ts";

const DOMAIN = "sign.delfos.example";

const accepted = {
  accountWasmHash:
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  verifier: {
    address: fixture.verifier,
    wasmHash:
      "e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76",
  },
  sponsor: fixture.sponsor,
  relyingPartyId: DOMAIN,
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

const origins = [
  {
    name: "its own https origin binds a domain",
    relyingPartyId: DOMAIN,
    origin: `https://${DOMAIN}`,
    binds: true,
  },
  {
    name: "plain http does not bind a domain",
    relyingPartyId: DOMAIN,
    origin: `http://${DOMAIN}`,
    binds: false,
  },
  {
    name: "a local page does not bind a domain",
    relyingPartyId: DOMAIN,
    origin: "http://localhost:5173",
    binds: false,
  },
  {
    name: "a local page on any port binds localhost",
    relyingPartyId: "localhost",
    origin: "http://localhost:5173",
    binds: true,
  },
  {
    name: "a look-alike host does not bind localhost",
    relyingPartyId: "localhost",
    origin: "http://localhost.evil.example",
    binds: false,
  },
  {
    name: "a loopback address does not bind localhost",
    relyingPartyId: "localhost",
    origin: "http://127.0.0.1:5173",
    binds: false,
  },
  {
    name: "local https does not bind localhost",
    relyingPartyId: "localhost",
    origin: "https://localhost",
    binds: false,
  },
];

describe("account release", () => {
  it.each(origins)(
    "decides that $name",
    ({ relyingPartyId, origin, binds }) => {
      const release = Schema.decodeUnknownSync(AccountRelease)({
        ...accepted,
        relyingPartyId,
      });

      assert.strictEqual(isRelyingPartyOrigin(release, origin), binds);
    },
  );

  it.effect.each(gates)("is refused when $name", ({ change }) =>
    Effect.gen(function* () {
      const refusal = yield* Effect.flip(
        Schema.decodeUnknownEffect(AccountRelease)({ ...accepted, ...change }),
      );

      assert.strictEqual(refusal._tag, "SchemaError");
    }),
  );
});
