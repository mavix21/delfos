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
import plan from "../../../contracts/event-plan.json" with { type: "json" };
import {
  NOW,
  market,
  otherContract,
  release,
} from "@delfos/account/test/trades";
import type { SignedTerms } from "@delfos/account/trade";
import { expect, type Page, test } from "@playwright/test";

import {
  at,
  holding,
  opaque,
  openRound,
  origin,
  rememberInAnotherTab,
  storedAccounts,
} from "./round-page";

const {
  Busy,
  Challenge,
  Created,
  Expired,
  Rejected,
  Pending,
  SignedIn,
  SignInChallenge,
  Settled,
  Unavailable,
  Unsettled,
  Verification,
} = SponsorshipAnswer.cases;

async function passUntil(page: Page, reached: () => Promise<number>) {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(1_000);

        return reached();
      },
      { intervals: [100] },
    )
    .toBe(1);
  await page.clock.setFixedTime(at(0));
}

test("each buy and cash-out takes one confirmation and settles from the ledger", async ({
  page,
}) => {
  const { answers, attempts, land, submitted } = await openRound(page);
  const price = page.getByRole("button", { name: /^Buy (Yes|No)$/ });
  const buy = page.getByRole("button", { name: /Buy Yes for/ });
  const cashOut = page.getByRole("button", { name: /Cash out for/ });
  const done = page.getByRole("button", { name: "Done" });
  const receipt = page.getByRole("link", { name: "View" });
  const amount = page.getByRole("textbox");
  const cash = page.getByTestId("cash");

  await amount.fill("2,01");
  await price.click();
  await buy.waitFor();
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });

  await page.evaluate(() => sessionStorage.setItem("cancelNext", "1"));
  await buy.click();
  await price.waitFor();
  await expect(amount).toHaveValue("2,01");
  expect(await attempts()).toEqual({ prompts: 1, assertions: 0 });
  expect(submitted()).toEqual([]);

  const sent: Array<SignedTerms> = [];
  answers.push(
    () => null,
    () => Rejected.make({ reason: "browser" }),
    (signed) => {
      sent.push(signed);

      return Settled.make({ hash: "00".repeat(32), ledger: 1 });
    },
  );
  await price.click();
  await buy.click();
  await passUntil(page, () => Promise.resolve(sent.length));
  await expect(done).toBeDisabled();
  await expect(receipt).toHaveCount(0);
  await page.getByRole("link", { name: "Portfolio" }).click();
  await page.getByRole("heading", { name: "Portfolio" }).waitFor();
  await expect(page.getByRole("main")).not.toContainText("$10.00");
  await page.getByRole("link", { name: "Live 5m" }).click();
  await expect(done).toBeDisabled();

  const [hash = ""] = sent.map((signed) => land(signed, 200_000n));
  await passUntil(page, () => receipt.count());
  await expect(receipt).toHaveAttribute("href", new RegExp(hash));
  await expect(page.getByTestId("received")).toHaveText("$3.94");
  await done.click();
  await expect(cash).toHaveText("$7.99");
  expect(await attempts()).toEqual({ prompts: 2, assertions: 1 });

  await page.getByRole("tab", { name: "Cash out" }).click();
  await expect(amount).toHaveValue("6.94");
  await page.getByRole("link", { name: "Portfolio" }).click();
  await page.getByRole("link", { name: "Live 5m" }).click();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Cash out" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(amount).toHaveValue("6.94");
  await amount.fill("1,21000");
  const salePrice = page.getByRole("button", { name: "Check price" });
  await salePrice.click();
  await expect(page.getByTestId("at-stake")).toHaveText("$5.73");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await salePrice.click();
  await cashOut.click();
  await receipt.waitFor();
  await done.click();
  await expect(cash).toHaveText("$9.95");
  expect(submitted()).toEqual([
    { action: "buy", outcome: "Yes", amount: 20_100_000n },
    { action: "sell", outcome: "Yes", amount: 69_415_572n },
  ]);
  expect(await attempts()).toEqual({ prompts: 3, assertions: 2 });
});

test("a cash-out receipt never shows the position of another account", async ({
  page,
}) => {
  await openRound(page);
  await page.getByRole("tab", { name: "Cash out" }).click();
  await page.getByRole("button", { name: "Check price" }).click();
  const cashOut = page.getByRole("button", { name: /Cash out for/ });
  await cashOut.waitFor();
  await rememberInAnotherTab(page, otherContract);
  await cashOut.click();
  await page.getByRole("link", { name: "View" }).waitFor();
  await expect(page.getByTestId("cash")).toContainText("$");
  await expect(page.getByTestId("remaining")).not.toContainText("$");
});

const setbacks = [
  {
    name: "the sponsor is too busy to send it",
    answer: () => Busy.make({ retryAfterSeconds: 5 }),
    next: /^Buy Yes$/,
  },
  {
    name: "its price expires before it is sent",
    answer: () => Expired.make({}),
    next: /Buy Yes for/,
  },
];

for (const { name, answer, next } of setbacks) {
  test(`keeps the order for a new decision when ${name}`, async ({ page }) => {
    const { answers, attempts, submitted } = await openRound(page);
    const amount = page.getByRole("textbox");

    answers.push(answer);
    await amount.fill("3");
    await page.getByRole("button", { name: /^Buy Yes$/ }).click();
    await page.getByRole("button", { name: /Buy Yes for/ }).click();
    await expect.poll(submitted).toHaveLength(1);
    await expect(page.getByRole("button", { name: next })).toBeEnabled();
    await expect(amount).toHaveValue("3");
    await expect(page.getByTestId("cash")).toHaveText("$10.00");
    expect(submitted()).toHaveLength(1);
    expect(await attempts()).toEqual({ prompts: 1, assertions: 1 });
  });
}

async function verifyGuest(page: Page) {
  const registrationId = crypto.randomUUID();
  await page.route(origin + "/api/sponsorship/registration", (route) => {
    const request = Schema.decodeUnknownSync(RegistrationRequest)(
      route.request().postDataJSON(),
    );

    return route.fulfill({
      json: RegistrationRequest.guards.Begin(request)
        ? Verification.make({
            url: `${origin}/?returned#registrationId=${registrationId}&token=1`,
          })
        : Challenge.make({
            release,
            registrationId,
            challenge: opaque(),
            userHandle: opaque(),
          }),
    });
  });
}

async function openMatch(page: Page) {
  const coverage = { firstLedger: 1, throughLedger: 2 };
  const kickoff = String(NOW + 3600n);
  const fixture = { id: 321, home: "Everton", away: "Sunderland", kickoff };

  const row = {
    market: otherContract,
    fixture,
    start: String(NOW),
    cutoff: kickoff,
    final: null,
    probabilityBps: 5000,
  };

  await page.route(origin + "/api/index/rounds", (route) =>
    route.fulfill({
      json: {
        ...coverage,
        rounds: [
          {
            ...row,
            market,
            fixture: null,
            cutoff: String(NOW),
            start: String(NOW - 300n),
          },
        ],
      },
    }),
  );
  await page.route(origin + "/api/index/football", (route) =>
    route.fulfill({ json: { ...coverage, matches: [row] } }),
  );
  await page.route(origin + "/api/index/receipt/" + otherContract, (route) =>
    route.fulfill({
      json: {
        ...coverage,
        ...row,
        listedBy: "a".repeat(64),
        claim: ["Awaiting"],
        finished: null,
        rules: {
          fixture,
          question: "pl_home_win_v1",
          provider: release.sponsor,
          arbiter: plan.deployer,
          resolver: plan.resolver,
          bond: "100000000",
          window: "3600",
          deadline: String(NOW + 90000n),
          fee_bps: 100,
        },
      },
    }),
  );

  await page.getByRole("link", { name: "Markets" }).click();
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox").fill("Everton");
  const match = page.getByRole("link", { name: /Everton/ });
  await match.waitFor();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(
    0,
  );
  await match.click();
  await page.getByRole("heading", { name: /Everton/ }).waitFor();
}

test("verification returns a guest to the selected match and clears the token", async ({
  page,
}) => {
  await openRound(page, true);
  await verifyGuest(page);
  await openMatch(page);
  await page.getByRole("button", { name: "Try with test money" }).click();
  await expect(
    page.getByRole("button", { name: "Save a passkey" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /Everton/ })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});

test("switching from BTC hides the old position and Portfolio can reopen live", async ({
  page,
}) => {
  await openRound(page);
  const position = page.getByRole("term").filter({ hasText: "Your pick: Yes" });
  await expect(position).toBeVisible();
  await page.route(origin + "/api/sponsorship/unsettled*", (route) =>
    route.abort(),
  );
  await openMatch(page);
  await expect(position).toBeHidden();
  await page.getByRole("tab", { name: "Cash out" }).click();
  await page.getByRole("link", { name: "Portfolio" }).click();
  await page.getByRole("button", { name: "Go to live round" }).click();
  await expect(page).toHaveURL(origin + "/");
  await expect(page.getByRole("tab", { name: "Buy" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("a guest sees a price and keeps the pick through account creation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { attempts } = await openRound(page, true);
  await verifyGuest(page);
  const amount = page.getByRole("textbox");
  const price = page.getByRole("button", { name: /^Buy (Yes|No)$/ });
  const no = page.getByRole("radio", { name: "No", exact: true });
  const proceeds = page.getByTestId("proceeds");
  const summary = page.getByTestId("summary");

  await expect(price).toBeInViewport({ ratio: 1 });
  await no.click();
  await amount.fill("2.001");
  await expect(price).toBeDisabled();
  await amount.fill("2.500");
  await expect(proceeds).toHaveCount(0);
  const reserved = await summary.boundingBox();
  await price.click();
  await expect(proceeds).toHaveText("$3.92");
  await expect(proceeds).toBeInViewport({ ratio: 1 });
  expect((await summary.boundingBox())?.height).toBe(reserved?.height);
  await page.getByRole("button", { name: /Buy No for/ }).click();
  await page.waitForURL("**/?returned");
  await expect(
    page.getByRole("button", { name: "Save a passkey" }),
  ).toBeInViewport({ ratio: 1 });
  await expect(no).toBeChecked();
  await expect(amount).toHaveValue("2.500");
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
});

test("an expired offer needs a new decision and cutoff ends trading", async ({
  page,
}) => {
  const { attempts, submitted } = await openRound(page);
  const buy = page.getByRole("button", { name: /Buy Yes for/ });
  const refresh = page.getByRole("button", { name: "Get a new price" });
  await page.getByRole("button", { name: /^Buy Yes$/ }).click();
  await buy.waitFor();
  await page.clock.setFixedTime(at(30));
  await refresh.waitFor();
  await expect(buy).toHaveCount(0);
  await page.clock.setFixedTime(at(300));
  await page.getByRole("button", { name: "Find the next round" }).waitFor();
  await expect(refresh).toHaveCount(0);
  expect(submitted()).toEqual([]);
  expect(await attempts()).toEqual({ prompts: 0, assertions: 0 });
});

test("a visitor with nothing at stake waits for the next round without a form or a click", async ({
  page,
}) => {
  const { listNext } = await openRound(page, true);
  const buy = page.getByRole("button", { name: /^Buy Yes$/ });
  const outcome = page.getByRole("radio", { name: "Yes", exact: true });
  const opensIn = page.getByRole("timer");

  const checkAgain = (isReached: () => Promise<boolean>) =>
    expect
      .poll(async () => {
        await page.clock.runFor(15_000);

        return isReached();
      })
      .toBe(true);

  await expect(buy).toBeEnabled();
  listNext(null);
  await page.clock.setFixedTime(at(400));
  await checkAgain(() => opensIn.isVisible());
  await expect(buy).toHaveCount(0);
  await expect(outcome).toHaveCount(0);

  listNext(otherContract);
  await checkAgain(() => buy.isEnabled());
  await expect(outcome).toBeVisible();
});

test("a buyer sees the round end, the winnings arrive and the result after a reload", async ({
  page,
}) => {
  const { finish, listNext, payWinner, submitted } = await openRound(page);
  const payout = page.getByTestId("payout");
  const cash = page.getByTestId("cash");

  const checkAgain = (read: () => Promise<string | null>) =>
    expect.poll(async () => {
      await page.clock.runFor(10_000);

      return read();
    });

  await page.getByRole("button", { name: /^Buy Yes$/ }).click();
  await page.getByRole("button", { name: /Buy Yes for/ }).click();
  await page.getByRole("link", { name: "View" }).waitFor();
  await page.clock.setFixedTime(at(300));
  await payout.waitFor();
  await expect(payout).not.toContainText("$");

  finish("Yes");
  await checkAgain(() => payout.textContent()).toBe("$6.92");
  await expect(cash).toBeVisible();
  await expect(cash).toHaveText("$8.00");

  payWinner();
  await checkAgain(() => cash.textContent()).toBe("$14.92");
  await expect(payout).toHaveText("$6.92");

  for (const next of [otherContract, null]) {
    listNext(next);
    await page.reload();
    await expect(page.getByTestId("note")).toContainText("$6.92");
  }

  expect(submitted()).toHaveLength(1);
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
