import { accountForCredential } from "@delfos/account/credential";
import { isSignIn } from "@delfos/account/owner-proof";
import { verifyRegistration } from "@delfos/account/registration";
import { release } from "@delfos/account/test/trades";
import {
  type Credit,
  RegistrationRequest,
  SignInRequest,
  SponsorshipAnswer,
} from "@delfos/relayer/answer";
import { expect, test } from "@playwright/test";
import { Option, Schema } from "effect";

import {
  holding,
  opaque,
  openRound,
  origin,
  storedAccounts,
} from "./round-page";

const {
  Challenge,
  Created,
  Pending,
  SignedIn,
  SignInChallenge,
  Unavailable,
  Unsettled,
} = SponsorshipAnswer.cases;

test("one resident passkey survives setup interruption without an assertion", async ({
  page,
}) => {
  const { device, attempts } = await openRound(page, true);

  const registrationId = crypto.randomUUID();

  const userHandle = opaque();
  const challenge = opaque();
  const credentials: Array<string> = [];
  device.on("WebAuthn.credentialAdded", ({ credential }) => {
    if (credential.isResidentCredential && credential.userHandle)
      credentials.push(credential.userHandle);
  });
  const registered = Promise.withResolvers<(typeof Created.Type)["account"]>();
  await page.route(origin + "/api/sponsorship/registration", async (route) => {
    const request = Schema.decodeUnknownSync(RegistrationRequest)(
      route.request().postDataJSON(),
    );

    if (RegistrationRequest.guards.Register(request)) {
      expect(
        Option.isSome(verifyRegistration(release, origin, challenge, request)),
      ).toBe(true);
      registered.resolve(request.account);

      return route.fulfill({ json: Pending.make({}) });
    }

    if (RegistrationRequest.guards.Resume(request)) {
      expect(request.account).toBe(await registered.promise);
      expect(request.registrationId).toBe(registrationId);

      return route.fulfill({
        json: checks.shift() ?? created("Added"),
      });
    }

    return route.fulfill({
      json: Challenge.make({ release, registrationId, challenge, userHandle }),
    });
  });
  const start = page.getByRole("button", { name: "Try with test money" });

  await start.click();
  await page.getByRole("button", { name: "Save a passkey" }).click();
  const account = await registered.promise;

  const created = (credit: Credit) => Created.make({ account, credit });

  const checks: Array<SponsorshipAnswer> = [
    created("Pending"),
    Unavailable.make({}),
    created("Unavailable"),
    created("Added"),
  ];

  await page.reload();

  await expect.poll(() => storedAccounts(page)).toMatchObject(holding(account));
  await expect
    .poll(
      async () => {
        await page.clock.runFor(15_000);

        return checks.length;
      },
      { timeout: 15_000 },
    )
    .toBe(0);
  await expect(start).toHaveCount(0);
  expect(credentials).toEqual([
    Buffer.from(userHandle, "base64url").toString("base64"),
  ]);
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
});

test("one assertion restores the account, reloads need none and a trade needs its own", async ({
  page,
}) => {
  const { attempts, device, authenticatorId, owner } = await openRound(
    page,
    true,
  );

  const account = accountForCredential(release, owner.credentialId);
  let challenge: string | undefined;
  let reachable = true;

  await page.route(origin + "/api/sponsorship/sign-in", (route) => {
    const request = Schema.decodeUnknownSync(SignInRequest)(
      route.request().postDataJSON(),
    );

    if (SignInRequest.guards.Begin(request)) {
      challenge = opaque();

      return route.fulfill({
        json: SignInChallenge.make({ challenge, release }),
      });
    }

    expect(request.challenge).toBe(challenge);
    expect(request.credentialId).toEqual(owner.credentialId);
    expect(Buffer.from(request.userHandle).toString("base64url")).toBe("AQID");
    expect(isSignIn(release, origin, owner, request)).toBe(true);

    return route.fulfill({
      json: reachable ? SignedIn.make({ account }) : Unavailable.make({}),
    });
  });
  await page.route(origin + "/api/sponsorship/unsettled*", (route) => {
    expect(new URL(route.request().url()).searchParams.get("account")).toBe(
      account,
    );

    return route.fulfill({
      json: reachable ? Unsettled.make({ trade: null }) : Unavailable.make({}),
    });
  });

  const signIn = page.getByRole("button", { name: "Sign in with my passkey" });
  const cash = page.getByTestId("cash");
  const amount = page.getByRole("textbox");

  await signIn.waitFor();
  await amount.fill("3");
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });

  await page.evaluate(() => sessionStorage.setItem("cancelNext", "1"));
  await signIn.click();
  await expect.poll(attempts).toEqual({ prompts: 1, assertions: 0 });
  await expect(signIn).toBeEnabled();
  expect(await storedAccounts(page)).toMatchObject(holding());

  reachable = false;
  await signIn.click();
  await expect.poll(attempts).toEqual({ prompts: 2, assertions: 1 });
  await expect(signIn).toBeEnabled();
  expect(await storedAccounts(page)).toMatchObject(holding());

  reachable = true;
  await signIn.click();
  await expect(cash).toHaveText("$10.00");
  await expect(amount).toHaveValue("3");
  expect(await storedAccounts(page)).toMatchObject(holding(account));

  const restored = { prompts: 3, assertions: 2 };

  await page.context().clearCookies();
  await page.goto("about:blank");
  await page.goBack();
  await expect(cash).toHaveText("$10.00");

  reachable = false;
  const unread = page.waitForResponse("**/api/sponsorship/unsettled*");
  await page.reload();
  await unread;
  reachable = true;
  await expect
    .poll(async () => {
      await page.clock.runFor(5_000);

      return cash.textContent();
    })
    .toBe("$10.00");
  expect(await attempts()).toEqual(restored);

  await page.getByRole("button", { name: /^Buy Yes$/ }).click();
  await page.getByRole("button", { name: /Buy Yes for/ }).waitFor();
  expect(await attempts()).toEqual(restored);
  await page.getByRole("button", { name: /Buy Yes for/ }).click();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await attempts()).toEqual({ prompts: 4, assertions: 3 });

  await page.getByRole("button", { name: "This device" }).click();
  await page.getByRole("button", { name: "Forget this device" }).click();
  await signIn.waitFor();
  expect(await storedAccounts(page)).toMatchObject(holding());

  const { credentials } = await device.send("WebAuthn.getCredentials", {
    authenticatorId,
  });

  expect(credentials).toHaveLength(1);
});
