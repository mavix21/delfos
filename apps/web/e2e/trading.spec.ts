import { verifyRegistration } from "@delfos/account/registration";
import {
  type Credit,
  RegistrationRequest,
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
    let prompts = 0;
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = async (options) => {
      sessionStorage.setItem("prompts", String(++prompts));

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

    if (url.pathname === "/api/trader" && !guest)
      return route.fulfill({ json: session });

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

  return { attempts, saleAmount, device };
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

  const { Browser, Challenge, Pending, Created, Unavailable } =
    SponsorshipAnswer.cases;

  const registrationId = crypto.randomUUID();

  const opaque = () =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    );

  const userHandle = opaque();
  const challenge = opaque();
  const credentials: Array<string> = [];
  device.on("WebAuthn.credentialAdded", ({ credential }) => {
    if (credential.isResidentCredential && credential.userHandle)
      credentials.push(credential.userHandle);
  });
  const registered = Promise.withResolvers<(typeof Created.Type)["account"]>();
  await page.route(origin + "/api/sponsorship/browser", (route) =>
    route.fulfill({ json: Browser.make({ csrfToken: opaque() }) }),
  );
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

  const remembered = async () => {
    const state = await page.context().storageState({ indexedDB: true });

    return state.origins.find((entry) => entry.origin === origin);
  };

  await expect.poll(remembered).toMatchObject({
    indexedDB: [
      { stores: [{ records: [{ key: "stellar-testnet", value: account }] }] },
    ],
  });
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
