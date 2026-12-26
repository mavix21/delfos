import { accountForCredential } from "@delfos/account/credential";
import { LOCAL_RELYING_PARTY } from "@delfos/account/release";
import { softwarePasskey } from "@delfos/account/test/software-passkey";
import { Effect, Schedule, Schema } from "effect";

import {
  type Credit,
  RegistrationRequest,
  SignInRequest,
  SponsorshipAnswer,
} from "../../src/answer.ts";
import { type PostRoute, readAnswer, visitor } from "../../src/test/visitor.ts";
import { RehearsalFailed } from "./report.ts";
import { ORIGIN, type Stage } from "./stage.ts";

const SHARED_ADDRESS = "203.0.113.7";

const checkAgain = { schedule: Schedule.spaced("2 seconds"), times: 60 };

const { Begin, Register, Resume } = RegistrationRequest.cases;

const { Challenge, Created, Owner, Rejected, SignInChallenge } =
  SponsorshipAnswer.guards;

const bytes = Schema.decodeSync(Schema.Uint8ArrayFromBase64Url);

const registration = Schema.encodeSync(
  Schema.fromJsonString(RegistrationRequest),
);

const signInBody = Schema.encodeSync(Schema.fromJsonString(SignInRequest));

export const unexpected = (check: string, answer: SponsorshipAnswer) =>
  new RehearsalFailed({ check, found: answer._tag });

export const openBrowser = Effect.fn("openBrowser")(function* ({
  gate,
  env,
}: Stage) {
  const browser = visitor(ORIGIN, SHARED_ADDRESS);

  const ask = (request: Request) =>
    gate.fetch(request, env).pipe(Effect.flatMap(browser.receive));

  yield* ask(browser.arrival());

  return {
    post: (route: PostRoute, body: string) =>
      Effect.suspend(() => ask(browser.request(route, body))),
  };
});

export const lookUp = (
  { gate, env }: Stage,
  route: "owner" | "unsettled",
  account: string,
) =>
  gate
    .fetch(
      new Request(`${ORIGIN}/api/sponsorship/${route}?account=${account}`),
      env,
    )
    .pipe(Effect.flatMap(readAnswer));

export const newCustomer = Effect.fn("newCustomer")(function* (stage: Stage) {
  const device = softwarePasskey(LOCAL_RELYING_PARTY, crypto.randomUUID());
  const browser = yield* openBrowser(stage);
  let assertions = 0;

  const passkeys = device.passkeys(
    () => {
      assertions += 1;
    },
    (honest) => ({ ...honest, origin: ORIGIN }),
  );

  const credentialId = bytes(device.credentialId);
  const account = accountForCredential(stage.release, credentialId);

  const issued = yield* browser.post(
    "registration",
    registration(Begin.make({})),
  );

  if (!Challenge(issued)) return yield* unexpected("a new passkey", issued);

  const { registrationId, challenge, userHandle } = issued;

  const register = browser.post(
    "registration",
    registration(
      Register.make({
        registrationId,
        account,
        credentialId,
        clientDataJSON: new TextEncoder().encode(
          JSON.stringify({
            type: "webauthn.create",
            challenge,
            origin: ORIGIN,
            crossOrigin: false,
          }),
        ),
        attestationObject: bytes(device.attestation()),
      }),
    ),
  );

  const resume = browser.post(
    "registration",
    registration(Resume.make({ registrationId, account })),
  );

  const untilCredit = (credit: Credit) =>
    resume.pipe(
      Effect.repeat({
        ...checkAgain,
        until: (answer) =>
          Rejected(answer) || (Created(answer) && answer.credit === credit),
      }),
      Effect.filterOrFail(
        (answer) => Created(answer) && answer.credit === credit,
        (answer) => unexpected(`an account with its credit ${credit}`, answer),
      ),
    );

  const answerChallenge = Effect.fn("answerChallenge")(function* (
    signIn: string,
  ) {
    const { rawId, response } = yield* Effect.promise(() =>
      passkeys.startAuthentication({ optionsJSON: { challenge: signIn } }),
    );

    return signInBody(
      SignInRequest.cases.Assert.make({
        challenge: signIn,
        credentialId: bytes(rawId),
        userHandle: bytes(userHandle),
        clientDataJSON: bytes(response.clientDataJSON),
        authenticatorData: bytes(response.authenticatorData),
        signature: bytes(response.signature),
      }),
    );
  });

  return {
    account,
    browser,
    device,
    passkeys,
    register,
    resume,
    untilCredit,

    assertions: () => assertions,

    creation: lookUp(stage, "owner", account).pipe(
      Effect.flatMap((answer) =>
        Owner(answer)
          ? Effect.succeed(answer.creation)
          : Effect.fail(unexpected("a verified creation", answer)),
      ),
    ),

    signIn: Effect.fn("signIn")(function* () {
      const cleanBrowser = yield* openBrowser(stage);

      const started = yield* cleanBrowser.post(
        "sign-in",
        signInBody(SignInRequest.cases.Begin.make({})),
      );

      if (!SignInChallenge(started)) {
        return yield* unexpected("a sign-in challenge", started);
      }

      const body = yield* answerChallenge(started.challenge);

      return {
        answer: yield* cleanBrowser.post("sign-in", body),
        repeated: yield* cleanBrowser.post("sign-in", body),
      };
    }),
  };
});

export type Customer = Effect.Success<ReturnType<typeof newCustomer>>;
