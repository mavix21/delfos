import { deriveAccount, verifyOwnerRule } from "@delfos/account/creation";
import { accountForCredential } from "@delfos/account/credential";
import { isSignIn } from "@delfos/account/owner-proof";
import { type AccountRelease, verifyRelease } from "@delfos/account/release";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { SignInRequest, SponsorshipAnswer } from "../answer.ts";
import { RequestRejected } from "../errors.ts";
import { network } from "../journal.ts";
import { Owner } from "../onboarding.ts";
import { RequestSeal } from "../request-seal.ts";

const { SignedIn, SignInChallenge } = SponsorshipAnswer.cases;

const rejected = () => new RequestRejected({ reason: "sign-in" });

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

export const signIn = Effect.fn("signIn")(function* (
  request: typeof SignInRequest.Type,
  release: AccountRelease,
  origin: string,
  browserId: string,
) {
  const sql = yield* SqlClient;
  const { seal } = yield* RequestSeal;
  const browser = yield* seal("sign-in", browserId);

  if (SignInRequest.guards.Begin(request)) {
    const challenge = base64Url(crypto.getRandomValues(new Uint8Array(32)));

    yield* sql`delete from sign_in_challenge where expires_at <= clock_timestamp()`;
    yield* sql`
      insert into sign_in_challenge (challenge, browser, origin, expires_at)
      values (${challenge}, ${browser}, ${origin}, clock_timestamp() + interval '2 minutes')
    `;

    return SignInChallenge.make({ challenge, release });
  }

  const consumed = yield* sql`
    delete from sign_in_challenge
    where challenge = ${request.challenge} and browser = ${browser}
      and origin = ${origin} and expires_at > clock_timestamp()
    returning challenge
  `;

  if (!consumed.length) return yield* rejected();

  const { credentialId, userHandle } = request;
  const account = accountForCredential(release, credentialId);

  const [owner] = yield* sql`
    select credential_id as "credentialId", public_key as "publicKey"
    from passkey_owner
    where rp = ${release.relyingPartyId} and network = ${network}
      and sponsor = ${release.sponsor} and account = ${account}
      and credential_id = ${credentialId} and user_handle = ${userHandle}
      and transaction_hash is not null
  `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Owner))));

  if (!owner || !isSignIn(release, origin, owner, request)) {
    return yield* rejected();
  }

  yield* verifyRelease(release);
  yield* verifyOwnerRule(release, deriveAccount(release, owner));

  return SignedIn.make({ account });
});
