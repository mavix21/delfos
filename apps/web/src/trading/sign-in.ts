import { accountForCredential } from "@delfos/account/credential";
import { isRelyingPartyOrigin } from "@delfos/account/release";
import { SignInRequest, SponsorshipAnswer } from "@delfos/relayer/answer";
import { Schema } from "effect";

import { isCancelled, post, type Setup } from "./passkey";
import { remember } from "./remembered";

const { Begin, Assert } = SignInRequest.cases;
const { SignInChallenge, SignedIn } = SponsorshipAnswer.guards;
const encode = Schema.encodeSync(Schema.fromJsonString(SignInRequest));
const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

async function assert(): Promise<Setup> {
  const issued = await post("sign-in", encode(Begin.make({})));

  if (
    !SignInChallenge(issued) ||
    window.top !== window ||
    !isRelyingPartyOrigin(issued.release, location.origin)
  )
    return "unrecognized";

  const { challenge, release } = issued;

  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: new Uint8Array(bytes(challenge)),
      rpId: release.relyingPartyId,
      userVerification: "required",
      timeout: 120000,
    },
  });

  if (
    !(credential instanceof PublicKeyCredential) ||
    !(credential.response instanceof AuthenticatorAssertionResponse) ||
    !credential.response.userHandle
  )
    return "unrecognized";

  const { response } = credential;
  const credentialId = new Uint8Array(credential.rawId);

  const answer = await post(
    "sign-in",
    encode(
      Assert.make({
        challenge,
        credentialId,
        userHandle: new Uint8Array(credential.response.userHandle),
        clientDataJSON: new Uint8Array(response.clientDataJSON),
        authenticatorData: new Uint8Array(response.authenticatorData),
        signature: new Uint8Array(response.signature),
      }),
    ),
  );

  if (
    !SignedIn(answer) ||
    answer.account !== accountForCredential(release, credentialId)
  )
    return "unrecognized";

  await remember(answer.account);

  return "saved";
}

export const signIn = () =>
  assert().catch((error: Error): Setup =>
    isCancelled(error) ? "cancelled" : "unrecognized",
  );
