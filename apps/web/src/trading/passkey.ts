import { accountForCredential } from "@delfos/account/creation";
import { ContractId, isRelyingPartyOrigin } from "@delfos/account/release";
import {
  type Credit,
  RegistrationRequest,
  SponsorshipAnswer,
} from "@delfos/relayer/answer";
import { Option, Schema } from "effect";
import { get, set } from "idb-keyval";

const network = "stellar-testnet";
const pending = "pending-creation";
const { Begin, Admit, Register, Resume } = RegistrationRequest.cases;
const decode = Schema.decodeSync(Schema.fromJsonString(SponsorshipAnswer));
const encode = Schema.encodeSync(Schema.fromJsonString(RegistrationRequest));
const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const { Browser, Challenge, Created, Verification, Pending, Rejected } =
  SponsorshipAnswer.guards;

const credited = {
  Pending: "funding",
  Added: "funded",
  Unavailable: "unfunded",
} satisfies Record<Credit, Setup>;

export const isChallenge = Schema.is(SponsorshipAnswer.cases.Challenge);

type Challenge = typeof SponsorshipAnswer.cases.Challenge.Type;

export type Setup =
  | Challenge
  | "guest"
  | "pending"
  | "saved"
  | "funding"
  | "funded"
  | "unfunded"
  | "retry"
  | "provider"
  | "unavailable"
  | "cancelled";

async function post(request: typeof RegistrationRequest.Type) {
  const options = {
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
  } satisfies RequestInit;

  const response = await fetch("/api/sponsorship/browser", {
    ...options,
    signal: AbortSignal.timeout(12000),
  });

  const browser = decode(await response.text());

  if (!Browser(browser)) throw new Error("Registration unavailable");

  const result = await fetch("/api/sponsorship/registration", {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": browser.csrfToken,
    },
    body: encode(request),
    signal: AbortSignal.timeout(50000),
  });

  return decode(await result.text());
}

const continuation = () =>
  Option.liftThrowable(() => sessionStorage.getItem(pending))().pipe(
    Option.flatMap(Schema.decodeUnknownOption(Schema.fromJsonString(Resume))),
  );

async function deploy(
  request: typeof Register.Type | typeof Resume.Type,
): Promise<Setup> {
  const answer = await post(request);

  if (Created(answer) && request.account === answer.account) {
    await set(network, answer.account);

    if (answer.credit === "Added") sessionStorage.removeItem(pending);

    return credited[answer.credit];
  }

  if (Rejected(answer) && answer.reason === "registration") {
    sessionStorage.removeItem(pending);

    return "provider";
  }

  return Pending(answer) ? "pending" : "retry";
}

async function resume(request: typeof Resume.Type): Promise<Setup> {
  const isConfirmed = (await get(network)) === request.account;
  const setup = await deploy(request).catch(setupFailure);

  if (!isConfirmed || setup === "funded" || setup === "unfunded") return setup;

  return setup === "provider" ? "saved" : "funding";
}

export async function openSetup(): Promise<Setup> {
  const params = new URLSearchParams(location.hash.slice(1));
  const registrationId = params.get("registrationId");
  const token = params.get("token");

  if (registrationId && token) {
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    const result = await post(Admit.make({ registrationId, token }));

    return Challenge(result) ? result : "unavailable";
  }

  const started = continuation();

  if (Option.isSome(started)) return resume(started.value);

  return Schema.is(ContractId)(await get(network)) ? "saved" : "guest";
}

export async function beginSetup(pick: string): Promise<Setup> {
  if (Option.isSome(continuation())) return openSetup();

  const result = await post(Begin.make({}));

  if (Verification(result)) {
    sessionStorage.setItem("return-pick", pick);
    location.assign(result.url);

    return "guest";
  }

  return Challenge(result) ? result : "unavailable";
}

export async function savePasskey({
  registrationId,
  release,
  challenge,
  userHandle,
}: Challenge): Promise<Setup> {
  if (window.top !== window || !isRelyingPartyOrigin(release, location.origin))
    return "unavailable";

  const name = "Delfos " + userHandle.slice(0, 6);

  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { id: release.relyingPartyId, name: "Delfos" },
      user: { id: new Uint8Array(bytes(userHandle)), name, displayName: name },
      challenge: new Uint8Array(bytes(challenge)),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required",
      },
      attestation: "none",
      timeout: 120000,
    },
  });

  if (
    !(credential instanceof PublicKeyCredential) ||
    !(credential.response instanceof AuthenticatorAttestationResponse)
  )
    return "provider";

  const credentialId = new Uint8Array(credential.rawId);

  if (credentialId.length < 1 || credentialId.length > 191) return "provider";

  const account = accountForCredential(release, credentialId);
  sessionStorage.setItem(
    pending,
    JSON.stringify(Resume.make({ registrationId, account })),
  );

  return deploy(
    Register.make({
      registrationId,
      account,
      credentialId,
      clientDataJSON: new Uint8Array(credential.response.clientDataJSON),
      attestationObject: new Uint8Array(credential.response.attestationObject),
    }),
  );
}

export function setupFailure(error: Error): Setup {
  if (error instanceof DOMException && error.name === "NotAllowedError")
    return "cancelled";

  return Option.isSome(continuation()) ? "retry" : "unavailable";
}
