import { verifyCreation } from "@delfos/account/creation";
import { CreationClaim } from "@delfos/account/credential";
import { LOCAL_RELYING_PARTY } from "@delfos/account/release";
import { verifyRegistration } from "@delfos/account/registration";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { RegistrationRequest, SponsorshipAnswer } from "../answer.ts";
import { GateClosed, RequestRejected } from "../errors.ts";
import { network } from "../journal.ts";
import { Owner } from "../onboarding.ts";
import { RequestSeal } from "../request-seal.ts";
import { Sponsorship } from "../sponsorship.ts";
import type { GateSettings } from "./settings.ts";
import { verifyToken } from "./turnstile.ts";

const { Challenge, Verification, Created } = SponsorshipAnswer.cases;

const rejected = () => new RequestRejected({ reason: "registration" });
const random = () => crypto.getRandomValues(new Uint8Array(32));
const encode = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

const Issued = Schema.Struct({
  challenge: Schema.String,
  userHandle: Schema.Uint8Array,
});

const Deployment = Schema.Struct({
  ...Owner.fields,
  confirmed: Schema.Boolean,
});

export const register = Effect.fn("register")(function* (
  request: typeof RegistrationRequest.Type,
  { release, widget }: GateSettings,
  origin: string,
  browserId: string,
) {
  const sql = yield* SqlClient;
  const { seal } = yield* RequestSeal;
  const browser = yield* seal("registration", browserId);
  const { sponsor, relyingPartyId: rp } = release;
  const local = rp === LOCAL_RELYING_PARTY;

  const challengeFor = Effect.fn("challengeFor")(function* (
    registrationId: string,
  ) {
    const challenge = encode(random());
    const userHandle = random();

    const rows = yield* sql`
      update registration_challenge set challenge = ${challenge}, user_handle = ${userHandle},
        expires_at = clock_timestamp() + interval '2 minutes'
      where id = ${registrationId} and browser = ${browser} and origin = ${origin}
        and sponsor = ${sponsor} and challenge is null and expires_at > clock_timestamp()
      returning id
    `;

    if (!rows.length) return yield* rejected();

    return Challenge.make({
      registrationId,
      release,
      challenge,
      userHandle: encode(userHandle),
    });
  });

  if (RegistrationRequest.guards.Begin(request)) {
    if (!local && Option.isNone(widget)) return yield* new GateClosed();

    const id = crypto.randomUUID();

    yield* sql`delete from registration_challenge where expires_at <= clock_timestamp()`;
    yield* sql`insert into registration_challenge (id,browser,origin,sponsor,expires_at)
      values (${id},${browser},${origin},${sponsor},clock_timestamp() + interval '2 minutes')`;

    if (Option.isNone(widget)) return yield* challengeFor(id);

    return Verification.make({
      url: `https://${widget.value.host}/verify?id=${id}`,
    });
  }

  const { registrationId } = request;

  if (RegistrationRequest.guards.Admit(request)) {
    if (Option.isNone(widget)) return yield* rejected();

    const rows = yield* sql`
      update registration_challenge set attempts = attempts + 1
      where id = ${registrationId} and browser = ${browser} and origin = ${origin}
        and sponsor = ${sponsor} and expires_at > clock_timestamp()
        and challenge is null and attempts < 3 returning id
    `;

    if (!rows.length) return yield* rejected();

    yield* verifyToken(widget.value, registrationId, request.token);

    return yield* challengeFor(registrationId);
  }

  const { account } = request;

  if (RegistrationRequest.guards.Register(request)) {
    const [issued] = yield* sql`
      delete from registration_challenge
      where id = ${registrationId} and browser = ${browser} and origin = ${origin}
        and sponsor = ${sponsor} and expires_at > clock_timestamp() and challenge is not null
      returning challenge, user_handle as "userHandle"
    `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Issued))));

    if (!issued) return yield* rejected();

    const owner = verifyRegistration(
      release,
      origin,
      issued.challenge,
      request,
    );

    if (Option.isNone(owner)) return yield* rejected();

    const inserted = yield* sql`
      insert into passkey_owner
        (registration_id, browser, rp, network, sponsor, account, user_handle, credential_id, public_key)
      values (${registrationId},${browser},${rp},${network},${sponsor},${account},
        ${issued.userHandle},${owner.value.credentialId},${owner.value.publicKey})
      on conflict do nothing returning registration_id
    `;

    if (!inserted.length) return yield* rejected();
  }

  return yield* deploy(request, release, browser);
});

const deploy = Effect.fn("deploy")(function* (
  {
    registrationId,
    account,
  }:
    | typeof RegistrationRequest.cases.Resume.Type
    | typeof RegistrationRequest.cases.Register.Type,
  release: GateSettings["release"],
  browser: string,
) {
  const sql = yield* SqlClient;
  const { sponsor, relyingPartyId: rp } = release;

  const [owner] = yield* sql`
    select credential_id as "credentialId", public_key as "publicKey", transaction_hash is not null as confirmed
    from passkey_owner where registration_id = ${registrationId} and browser = ${browser}
      and rp = ${rp} and network = ${network} and sponsor = ${sponsor} and account = ${account}
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Deployment))));

  if (!owner) return yield* rejected();

  const sponsorship = yield* Sponsorship;

  const created = sponsorship
    .fund(account)
    .pipe(Effect.map((credit) => Created.make({ account, credit })));

  if (owner.confirmed) return yield* created;

  const outcome = yield* sponsorship.create(registrationId);

  if (!SponsorshipAnswer.guards.Settled(outcome)) return outcome;

  const claim = yield* Schema.encodeEffect(CreationClaim)({
    credentialId: owner.credentialId,
    publicKey: owner.publicKey,
    transactionHash: outcome.hash,
    ledger: outcome.ledger,
  });

  const evidence = yield* verifyCreation(release, claim);

  if (evidence.account !== account) return yield* rejected();

  yield* sql`
    with confirmed as (
      update passkey_owner set transaction_hash = ${evidence.transactionHash}, ledger = ${evidence.ledger},
        account_wasm_hash = ${evidence.accountWasmHash}, constructor_args_hash = ${evidence.constructorArgsHash}
      where registration_id = ${registrationId} and transaction_hash is null
      returning network, account
    )
    insert into funding_job (network, account, request_id)
      select network, account, ${crypto.randomUUID()} from confirmed
  `;

  return yield* created;
});
