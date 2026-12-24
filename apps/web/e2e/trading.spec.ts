import { accountForCredential } from "@delfos/account/credential";
import { isSignIn } from "@delfos/account/owner-proof";
import { verifyRegistration } from "@delfos/account/registration";
import {
  type Credit,
  RegistrationRequest,
  SignInRequest,
  SponsorshipAnswer,
} from "@delfos/relayer/answer";
import { Option, Schema } from "effect";
import {
  browserTrader,
  NOW,
  RP_ID,
  release,
} from "@delfos/account/test/trades";
import { expect, test, type Page } from "@playwright/test";
import { toCrossJSON } from "seroval";

const origin = "https://" + RP_ID;

const accountKey = "stellar-testnet";

const { Browser, Challenge, Created, Pending, SignedIn } =
  SponsorshipAnswer.cases;

const { SignInChallenge, Unavailable, Unsettled } = SponsorshipAnswer.cases;

const opaque = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

const remembering = (account: string) => ({
  cookies: [],
  origins: [
    {
      origin,
      localStorage: [],
      indexedDB: [
        {
          name: "keyval-store",
          version: 1,
          stores: [
            {
              name: "keyval",
              autoIncrement: false,
              records: [{ key: accountKey, value: account }],
              indexes: [],
            },
          ],
        },
      ],
    },
  ],
});

async function storedAccounts(page: Page) {
  const { origins } = await page.context().storageState({ indexedDB: true });

  return origins.find((entry) => entry.origin === origin);
}

const holding = (...accounts: Array<string>) => ({
  indexedDB: [
    {
      stores: [
        { records: accounts.map((value) => ({ key: accountKey, value })) },
      ],
    },
  ],
});

const at = (seconds: number) => new Date((Number(NOW) + seconds) * 1000);

async function openRound(page: Page, guest = false) {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );

  const publicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", keys.publicKey),
  );

  const credentialId = crypto.getRandomValues(new Uint8Array(32));

  const { session, round, rpc, saleAmount } = browserTrader({
    credentialId,
    publicKey,
  });

  if (!guest)
    await page.context().setStorageState(remembering(session.evidence.account));

  const device = await page.context().newCDPSession(page);
  await device.send("WebAuthn.enable");

  const { authenticatorId } = await device.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );

  await device.send("WebAuthn.addCredential", {
    authenticatorId,
    credential: {
      credentialId: Buffer.from(credentialId).toString("base64"),
      isResidentCredential: true,
      rpId: RP_ID,
      privateKey: Buffer.from(
        await crypto.subtle.exportKey("pkcs8", keys.privateKey),
      ).toString("base64"),
      signCount: 0,
      userHandle: "AQID",
    },
  });
  let assertions = 0;
  device.on("WebAuthn.credentialAsserted", () => assertions++);
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = async (options) => {
      const prompts = Number(sessionStorage.getItem("prompts")) + 1;
      sessionStorage.setItem("prompts", String(prompts));

      if (sessionStorage.getItem("cancelNext")) {
        sessionStorage.removeItem("cancelNext");
        throw new DOMException("cancelled", "NotAllowedError");
      }

      return get(options);
    };
  });
  await page.clock.setFixedTime(at(0));
  await page.route(origin + "/**", async (route) => {
    const url = new URL(route.request().url());

    if (url.pathname === "/api/trader") return route.fulfill({ json: session });

    if (url.pathname === "/api/sponsorship/browser")
      return route.fulfill({ json: Browser.make({ csrfToken: opaque() }) });

    if (url.pathname === "/api/sponsorship/unsettled")
      return route.fulfill({ json: Unsettled.make({ trade: null }) });

    if (url.pathname.startsWith("/_serverFn/"))
      return route.fulfill({
        headers: { "x-tss-serialized": "true" },
        json: toCrossJSON({ result: { round } }),
      });

    return route.fulfill({
      response: await page.request.get(url.pathname + url.search),
    });
  });
  await page.route("https://soroban-testnet.stellar.org/**", async (route) => {
    const request = route.request();
    const response = await rpc(request.url(), { body: request.postData() });

    return route.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": origin },
      body: await response.text(),
    });
  });
  await page.goto(origin);

  const attempts = async () => ({
    prompts: await page.evaluate(() =>
      Number(sessionStorage.getItem("prompts")),
    ),
    assertions,
  });

  const owner = { credentialId, publicKey };

  return { attempts, saleAmount, device, authenticatorId, owner };
}

test("cancellation preserves the order and each fresh confirmation uses one passkey assertion", async ({
  page,
}) => {
  const { attempts, saleAmount } = await openRound(page);
  const price = page.getByRole("button", { name: "Check price" });
  const buy = page.getByRole("button", { name: /Buy Yes for/ });
  const done = page.getByRole("button", { name: "Done" });
  const amount = page.getByRole("textbox");

  await amount.fill("2,01");
  await price.click();
  await buy.waitFor();
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
  await page.evaluate(() => sessionStorage.setItem("cancelNext", "1"));
  await buy.click();
  await expect(amount).toHaveValue("2,01");
  expect(await attempts()).toEqual({ prompts: 1, assertions: 0 });
  await price.click();
  await buy.click();
  await done.click();
  expect(await attempts()).toEqual({ prompts: 2, assertions: 1 });
  await page.getByRole("tab", { name: "Buy" }).press("ArrowRight");
  await expect(amount).toHaveValue("3.00");
  await price.click();
  const edit = page.getByRole("button", { name: "Edit" });
  await edit.click();
  expect(saleAmount()).toBe(30_000_001n);
  await page.getByRole("radio", { name: "No", exact: true }).click();
  await expect(amount).toHaveValue("");
  await page.getByRole("radio", { name: "Yes", exact: true }).click();
  await amount.fill("1,21000");
  await price.click();
  await expect(page.getByRole("definition").last()).toHaveText("$1.79");
  expect(saleAmount()).toBe(12_100_000n);
  await edit.click();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await price.click();
  await expect(page.getByRole("definition").last()).toHaveText("$0.00");
  await page.getByRole("button", { name: /Cash out for/ }).click();
  await done.waitFor();
  expect(saleAmount()).toBe(30_000_001n);
  expect(await attempts()).toEqual({ prompts: 3, assertions: 2 });
});

test("a guest can review a price without signing", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { attempts } = await openRound(page, true);
  const amount = page.getByRole("textbox");
  const price = page.getByRole("button", { name: "Check price" });
  await expect(price).toBeInViewport({ ratio: 1 });
  await amount.fill("2.001");
  await expect(price).toBeDisabled();
  await amount.fill("2.000");
  await expect(price).toBeEnabled();
  await price.click();
  const payout = page.getByRole("definition").last();
  await expect(payout).toHaveText("$3.92");
  await expect(payout).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Edit" })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    page.getByRole("button", { name: /Buy Yes for/ }),
  ).toBeDisabled();
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
});

test("an expired offer needs a new decision and cutoff ends trading", async ({
  page,
}) => {
  const { attempts } = await openRound(page);
  const buy = page.getByRole("button", { name: /Buy Yes for/ });
  const refresh = page.getByRole("button", { name: "Get a new price" });
  await page.getByRole("button", { name: "Check price" }).click();
  await buy.waitFor();
  await page.clock.setFixedTime(at(30));
  await refresh.waitFor();
  await expect(buy).toHaveCount(0);
  await page.clock.setFixedTime(at(300));
  await page.getByRole("button", { name: "Find the next round" }).waitFor();
  await expect(refresh).toHaveCount(0);
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
});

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
  const challenges: Array<string> = [];
  let reachable = true;

  await page.route(origin + "/api/sponsorship/sign-in", (route) => {
    const request = Schema.decodeUnknownSync(SignInRequest)(
      route.request().postDataJSON(),
    );

    if (SignInRequest.guards.Begin(request)) {
      challenges.push(opaque());

      return route.fulfill({
        json: SignInChallenge.make({
          challenge: challenges.at(-1) ?? "",
          release,
        }),
      });
    }

    expect(request.challenge).toBe(challenges.at(-1));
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
  const cash = page.getByRole("definition").first();

  await signIn.waitFor();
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

  await page.getByRole("button", { name: "Check price" }).click();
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
