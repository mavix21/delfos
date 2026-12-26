import {
  creation,
  derived,
  passkey,
  read,
  treasury,
} from "@delfos/account/test/submissions";
import { CreationClaim } from "@delfos/account/credential";
import { release, RP_ORIGIN } from "@delfos/account/test/trades";
import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import {
  type Credit,
  RegistrationRequest,
  SponsorshipAnswer,
} from "../answer.ts";
import { DAILY_CREDITS } from "../journal.ts";
import { gateWorld, type Visitor } from "../test/gate-world.ts";

const { Begin, Admit, Register, Resume } = RegistrationRequest.cases;
const world = gateWorld();
const host = "check.delfos.example";
const { Owner, Rejected, Created } = SponsorshipAnswer.cases;
const refused = Rejected.make({ reason: "registration" });

const post = (visitor: Visitor, body: Record<string, string>) =>
  visitor.post("registration", JSON.stringify(body));

const start = Effect.fn("start")(function* () {
  yield* world.startClock;
  const { visit, fundUnpaid, lookUp } = world.open({ fixture: false });

  const browser = yield* visit({
    env: {
      ...world.env(),
      TURNSTILE_HOST: host,
      TURNSTILE_SITE_KEY: "test",
      TURNSTILE_SECRET: "test",
    },
  });

  const verification = yield* post(browser, Begin.make({}));

  assert(SponsorshipAnswer.guards.Verification(verification));

  const registrationId = new URL(verification.url).searchParams.get("id");

  assert(registrationId);
  const admit = Admit.make({ registrationId, token: "challenge-token" });
  const rpc = fetch;

  const result = {
    success: true,
    hostname: host,
    action: "register",
    cdata: registrationId,
  };

  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) =>
    String(url).startsWith("https://challenges.cloudflare.com/")
      ? Promise.resolve(Response.json(result))
      : rpc(url, init),
  );

  return { browser, admit, result, visit, fundUnpaid, lookUp };
});

const issue = Effect.fn("issue")(function* () {
  const { browser, admit, visit, fundUnpaid, lookUp } = yield* start();
  const challenge = yield* post(browser, admit);

  assert(SponsorshipAnswer.guards.Challenge(challenge));

  const client = {
    type: "webauthn.create",
    challenge: challenge.challenge,
    origin: RP_ORIGIN,
    crossOrigin: false,
  };

  const resume = Resume.make({
    registrationId: admit.registrationId,
    account: derived.account,
  });

  const register = Schema.encodeSync(Register)(
    Register.make({
      account: resume.account,
      registrationId: resume.registrationId,
      credentialId: Schema.decodeSync(Schema.Uint8ArrayFromBase64Url)(
        creation.credentialId,
      ),
      clientDataJSON: new TextEncoder().encode(JSON.stringify(client)),
      attestationObject: Schema.decodeSync(Schema.Uint8ArrayFromBase64Url)(
        passkey.attestation(),
      ),
    }),
  );

  return {
    browser,
    visit,
    register,
    resume,
    challenge,
    fundUnpaid,
    lookUp,
  };
});

const confirm = Effect.fn("confirm")(function* () {
  const { browser, register, resume, fundUnpaid, lookUp } = yield* issue();
  world.chain.executables.delete(derived.account);
  yield* post(browser, register);
  const transactionHash = world.lastHash;
  world.land(world.lastSent);
  world.chain.executables.set(derived.account, release.accountWasmHash);

  return {
    check: post(browser, resume),
    fundUnpaid,
    owner: lookUp("owner", derived.account),
    transactionHash,
  };
});

const payouts = () =>
  new Set(
    world.chain.sent.filter(
      (envelope) => read(envelope).transaction.source === treasury,
    ),
  );

const created = (credit: Credit) =>
  Created.make({ account: derived.account, credit });

it.effect(
  "issues a challenge without a widget only on the local development host",
  () =>
    Effect.gen(function* () {
      const local = yield* world
        .open({ acceptsLocalhost: true })
        .visit({ env: { ...world.env(), RELYING_PARTY_ID: "localhost" } });

      const deployed = yield* world.open().visit();

      assert.strictEqual(
        (yield* post(local, Begin.make({})))._tag,
        "Challenge",
      );
      assert.strictEqual(
        (yield* post(deployed, Begin.make({})))._tag,
        "Unavailable",
      );
    }),
);

it.effect("consumes verification once in the initiating browser", () =>
  Effect.gen(function* () {
    const { browser, visit, admit } = yield* start();

    assert.deepStrictEqual(yield* post(yield* visit(), admit), refused);
    assert.strictEqual((yield* post(browser, admit))._tag, "Challenge");
    assert.deepStrictEqual(yield* post(browser, admit), refused);
  }),
);

it.effect.each([
  { name: "another action", change: { action: "signin" } },
  { name: "another registration", change: { cdata: crypto.randomUUID() } },
  { name: "a child host", change: { hostname: "other." + host } },
])("rejects a Turnstile result for $name", ({ change }) =>
  Effect.gen(function* () {
    const { browser, admit, result } = yield* start();
    Object.assign(result, change);
    assert.deepStrictEqual(yield* post(browser, admit), refused);
  }),
);

it.effect.each([
  {
    name: "a different challenge",
    change: {
      clientDataJSON: Schema.encodeSync(Schema.StringFromBase64Url)(
        JSON.stringify({
          type: "webauthn.create",
          origin: RP_ORIGIN,
          challenge: "another",
        }),
      ),
    },
  },
  {
    name: "an off-curve point",
    change: {
      attestationObject: passkey.attestation({ point: new Uint8Array(65) }),
    },
  },
  {
    name: "another RP",
    change: { attestationObject: passkey.attestation({ rp: host }) },
  },
  {
    name: "no user verification",
    change: { attestationObject: passkey.attestation({ flags: 0x41 }) },
  },
  {
    name: "an account substitution",
    change: { account: release.verifier.address },
  },
])("consumes the challenge but refuses $name", ({ change }) =>
  Effect.gen(function* () {
    const { browser, register } = yield* issue();

    assert.deepStrictEqual(
      yield* post(browser, { ...register, ...change }),
      refused,
    );
    assert.deepStrictEqual(yield* post(browser, register), refused);
  }),
);

it.effect("refuses a registration after its challenge expires", () =>
  Effect.gen(function* () {
    const { browser, register } = yield* issue();

    yield* world.query(
      (sql) => sql`update registration_challenge set expires_at = 'epoch'`,
    );
    assert.deepStrictEqual(yield* post(browser, register), refused);
  }),
);

it.effect(
  "resumes the original deployment and issues one job only after the owner rule matches",
  () =>
    Effect.gen(function* () {
      const { browser, visit, register, resume, challenge } = yield* issue();
      world.chain.executables.delete(derived.account);
      const stranger = yield* visit();

      assert.deepStrictEqual(yield* post(stranger, register), refused);
      assert.strictEqual((yield* post(browser, register))._tag, "Pending");
      assert.deepStrictEqual(yield* post(browser, register), refused);
      assert.deepStrictEqual(yield* post(stranger, resume), refused);

      const jobs = world.query(
        (sql) => sql`
    select account, user_handle as handle, transaction_hash as hash
    from funding_job join passkey_owner using (network,account)`,
      );

      assert.deepStrictEqual(yield* jobs, []);
      assert.deepStrictEqual(
        yield* browser.quote(),
        Rejected.make({ reason: "account" }),
      );

      const { lastHash, lastSent } = world;
      world.land(lastSent);
      assert.deepStrictEqual(
        yield* post(browser, resume),
        Rejected.make({ reason: "account" }),
      );
      assert.deepStrictEqual(yield* jobs, []);

      world.chain.executables.set(derived.account, release.accountWasmHash);

      assert.deepStrictEqual(yield* post(browser, resume), created("Pending"));
      assert.deepStrictEqual(yield* post(browser, resume), created("Pending"));
      assert.strictEqual((yield* browser.quote())._tag, "Quoted");
      assert.deepStrictEqual(yield* jobs, [
        {
          account: derived.account,
          handle: Buffer.from(challenge.userHandle, "base64url"),
          hash: lastHash,
        },
      ]);

      const duplicate = yield* issue();

      assert.deepStrictEqual(
        yield* post(duplicate.browser, duplicate.register),
        refused,
      );
    }),
);

it.effect("credits a confirmed account once through racing checks", () =>
  Effect.gen(function* () {
    const { check, owner, transactionHash } = yield* confirm();

    assert.deepStrictEqual(yield* owner, Rejected.make({ reason: "account" }));

    const race = Effect.all([check, check, check, check], {
      concurrency: "unbounded",
    });

    yield* race;
    assert.strictEqual(payouts().size, 1);
    assert.deepStrictEqual(
      yield* owner,
      Owner.make({
        release,
        creation: yield* Schema.decodeEffect(CreationClaim)({
          ...creation,
          transactionHash,
        }),
      }),
    );

    world.land(world.lastSent, "FAILED");
    assert.deepStrictEqual(yield* check, created("Pending"));
    assert.strictEqual(payouts().size, 2);

    world.land(world.lastSent);
    yield* race;
    assert.deepStrictEqual(yield* check, created("Added"));
    assert.strictEqual(payouts().size, 2);
  }),
);

it.effect("pays a waiting credit after its customer leaves", () =>
  Effect.gen(function* () {
    const { check, fundUnpaid } = yield* confirm();
    yield* world.setPaused("funding", true);

    assert.deepStrictEqual(yield* check, created("Unavailable"));
    assert.strictEqual(payouts().size, 0);

    yield* world.setPaused("funding", false);
    yield* fundUnpaid;
    world.land(world.lastSent);

    assert.deepStrictEqual(yield* check, created("Added"));
    yield* fundUnpaid;
    assert.strictEqual(payouts().size, 1);
  }),
);

it.effect("keeps a credit for the next day once the day's are paid", () =>
  Effect.gen(function* () {
    const { check } = yield* confirm();
    yield* world.payCredits(DAILY_CREDITS);

    assert.deepStrictEqual(yield* check, created("Unavailable"));
    assert.strictEqual(payouts().size, 0);

    yield* TestClock.adjust("1 day");
    assert.deepStrictEqual(yield* check, created("Pending"));
    assert.strictEqual(payouts().size, 1);
  }),
);

it.effect(
  "keeps registration available while another source stalls request bodies",
  () =>
    Effect.gen(function* () {
      const { browser, visit, admit } = yield* start();
      const other = yield* visit({ ip: "203.0.113.8" });

      yield* Effect.forEach(Array.from({ length: 8 }), () =>
        Effect.gen(function* () {
          const reading = Promise.withResolvers<void>();

          const body = new ReadableStream(
            { pull: () => reading.resolve() },
            { highWaterMark: 0 },
          );

          yield* Effect.forkChild(other.post("registration", body));
          yield* Effect.promise(() => reading.promise);
        }),
      );

      assert.strictEqual((yield* post(browser, admit))._tag, "Challenge");
    }),
);

it.effect("classifies an unreadable issued record as unavailable", () =>
  Effect.gen(function* () {
    const { browser, register } = yield* issue();

    yield* world.query(
      (sql) => sql`update registration_challenge set user_handle = null`,
    );
    assert.strictEqual((yield* post(browser, register))._tag, "Unavailable");
  }),
);
