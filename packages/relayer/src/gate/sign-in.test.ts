import type { Passkeys } from "@delfos/account/signing";
import { creation, derived, passkey } from "@delfos/account/test/submissions";
import { release } from "@delfos/account/test/trades";
import { assert, it } from "@effect/vitest";
import { Networks, xdr } from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";

import { SignInRequest, SponsorshipAnswer } from "../answer.ts";
import { gateWorld, type Visitor } from "../test/gate-world.ts";

const { Begin, Assert } = SignInRequest.cases;
const { Rejected, SignedIn, Unavailable } = SponsorshipAnswer.cases;
const world = gateWorld();
const refused = Rejected.make({ reason: "sign-in" });
const signedIn = SignedIn.make({ account: derived.account });
const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);
const userHandle = Buffer.from("opaque handle").toString("base64url");

type Alteration = Parameters<typeof passkey.passkeys>[1];

const post = (visitor: Visitor, body: Record<string, string>) =>
  visitor.post("sign-in", JSON.stringify(body));

const ownPasskey = Effect.fn("ownPasskey")(function* () {
  yield* world.startClock;
  yield* world.query(
    (sql) => sql`
      insert into passkey_owner ${sql.insert({
        registration_id: crypto.randomUUID(),
        browser: "the browser that registered",
        rp: release.relyingPartyId,
        network: Networks.TESTNET,
        sponsor: release.sponsor,
        account: derived.account,
        user_handle: bytes(userHandle),
        credential_id: bytes(creation.credentialId),
        public_key: bytes(creation.publicKey),
        transaction_hash: creation.transactionHash,
        ledger: creation.ledger,
      })}
    `,
  );

  return world.open({ fixture: false });
});

const assertion = Effect.fn("assertion")(function* (
  visitor: Visitor,
  altered?: Alteration,
) {
  const issued = yield* post(visitor, Begin.make({}));

  assert(SponsorshipAnswer.guards.SignInChallenge(issued));

  const { startAuthentication }: Passkeys = passkey.passkeys(
    undefined,
    altered,
  );

  const { rawId, response } = yield* Effect.promise(() =>
    startAuthentication({ optionsJSON: { challenge: issued.challenge } }),
  );

  return yield* Schema.encodeEffect(Assert)(
    Assert.make({
      challenge: issued.challenge,
      credentialId: bytes(rawId),
      userHandle: bytes(userHandle),
      clientDataJSON: bytes(response.clientDataJSON),
      authenticatorData: bytes(response.authenticatorData),
      signature: bytes(response.signature),
    }),
  );
});

it.effect(
  "restores the original account once per challenge without paying or creating",
  () =>
    Effect.gen(function* () {
      const { visit, fundUnpaid } = yield* ownPasskey();
      const visitor = yield* visit();
      const signed = yield* assertion(visitor);

      assert.deepStrictEqual(yield* post(yield* visit(), signed), refused);
      assert.deepStrictEqual(yield* post(visitor, signed), signedIn);
      assert.deepStrictEqual(yield* post(visitor, signed), refused);

      yield* fundUnpaid;
      assert.deepStrictEqual(world.chain.sent, []);
    }),
);

it.effect.each<{ name: string; altered?: Alteration; sent?: object }>([
  {
    name: "a registration ceremony",
    altered: (honest) => ({ ...honest, type: "webauthn.create" }),
  },
  {
    name: "another challenge",
    altered: (honest) => ({ ...honest, challenge: "another" }),
  },
  {
    name: "another origin",
    altered: (honest) => ({ ...honest, origin: "https://elsewhere.example" }),
  },
  {
    name: "a framed page",
    altered: (honest) => ({ ...honest, crossOrigin: true }),
  },
  {
    name: "another RP",
    altered: (honest) => ({ ...honest, rpId: "elsewhere.example" }),
  },
  {
    name: "no user verification",
    altered: (honest) => ({ ...honest, flags: 0x01 }),
  },
  {
    name: "another key",
    altered: (honest) => ({
      ...honest,
      secretKey: new Uint8Array(32).fill(1),
    }),
  },
  { name: "another user handle", sent: { userHandle: "AQID" } },
  { name: "an unregistered credential", sent: { credentialId: "AQID" } },
])("consumes the challenge but refuses $name", ({ altered, sent }) =>
  Effect.gen(function* () {
    const { visit } = yield* ownPasskey();
    const visitor = yield* visit();
    const signed = yield* assertion(visitor, altered);

    assert.deepStrictEqual(
      yield* post(visitor, { ...signed, ...sent }),
      refused,
    );
    assert.deepStrictEqual(yield* post(visitor, signed), refused);
  }),
);

it.effect("refuses an expired challenge and an unconfirmed creation", () =>
  Effect.gen(function* () {
    const { visit } = yield* ownPasskey();
    const visitor = yield* visit();
    const late = yield* assertion(visitor);

    yield* world.query(
      (sql) => sql`update sign_in_challenge set expires_at = 'epoch'`,
    );
    assert.deepStrictEqual(yield* post(visitor, late), refused);

    const early = yield* assertion(visitor);

    yield* world.query(
      (sql) => sql`update passkey_owner set transaction_hash = null`,
    );
    assert.deepStrictEqual(yield* post(visitor, early), refused);
  }),
);

it.effect("separates a changed owner rule from an unreachable ledger", () =>
  Effect.gen(function* () {
    const { visit } = yield* ownPasskey();
    const visitor = yield* visit();

    world.chain.views.set("get_context_rules_count", xdr.ScVal.scvU32(2));
    assert.deepStrictEqual(
      yield* post(visitor, yield* assertion(visitor)),
      Rejected.make({ reason: "account" }),
    );

    world.chain.executables.delete(release.verifier.address);
    assert.deepStrictEqual(
      yield* post(visitor, yield* assertion(visitor)),
      Unavailable.make({}),
    );
  }),
);
