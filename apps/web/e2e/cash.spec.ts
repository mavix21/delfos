import { SponsorshipAnswer, WithdrawalBody } from "@delfos/relayer/answer";
import { ANCHOR_CASHIER } from "@delfos/account/withdrawal";
import { expect, test } from "@playwright/test";
import { Schema } from "effect";

import { openRound, origin, storeInAnotherTab } from "./round-page";

const { Pending } = SponsorshipAnswer.cases;

const decodeBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(WithdrawalBody),
);

test("a withdrawal interrupted while sending finishes without a second confirmation", async ({
  page,
}) => {
  const { account, attempts, landWithdrawal } = await openRound(page);
  const bodies: Array<string | null> = [];
  let isPaid = false;
  let landed = "";

  await page.route("https://testanchor.stellar.org/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        transaction: {
          status: isPaid ? "completed" : "pending_user_transfer_start",
          amount_in: "3",
          amount_in_asset:
            "stellar:USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          amount_out: "2.7",
          amount_out_asset: "iso4217:USD",
          withdraw_anchor_account: ANCHOR_CASHIER,
          withdraw_memo: "7",
          withdraw_memo_type: "id",
        },
      },
    }),
  );
  await page.route(origin + "/api/sponsorship/withdrawal", (route) => {
    const body = route.request().postData();
    bodies.push(body);

    if (bodies.length === 1) return route.abort();

    const { withdrawal, authorization } = decodeBody(body);

    if (!isPaid) landed = landWithdrawal(withdrawal, authorization);
    isPaid = true;

    return route.fulfill({ json: Pending.make({ hash: landed }) });
  });

  await storeInAnotherTab(page, [
    [`anchor-session ${account}`, "token"],
    [
      `cash-transfer ${account}`,
      {
        direction: "withdraw",
        id: "started",
        page: "https://testanchor.stellar.org/form",
        pageOpensUntil: 0,
      },
    ],
  ]);
  await page.getByRole("link", { name: "Portfolio" }).click();
  await expect(page.getByText("$10.00")).toBeVisible();
  await page.getByRole("button", { name: "View withdrawal" }).click();
  await page.getByRole("button", { name: "Withdraw $3.00" }).click();
  await expect.poll(() => bodies.length).toBe(1);
  await page.reload();
  await expect(page.getByText("$7.00")).toBeVisible();
  await page.getByRole("button", { name: "View withdrawal" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Add cash" })).toBeVisible();

  expect(new Set(bodies).size).toBe(1);
  expect(bodies.length).toBeGreaterThan(1);
  expect(await attempts()).toEqual({ prompts: 1, assertions: 1 });
});
