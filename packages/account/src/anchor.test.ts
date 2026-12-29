import { assert, describe, it } from "@effect/vitest";
import { xdr } from "@stellar/stellar-sdk";
import { Effect } from "effect";
import { afterEach, vi } from "vitest";

import { readTransfer, startTransfer } from "./anchor.ts";
import fixture from "./fixtures/anchor-challenge.json" with { type: "json" };
import { otherContract } from "./test/trades.ts";
import { encodeEntries, readChallenge } from "./web-auth.ts";

const { account, challenge } = fixture;

afterEach(() => {
  vi.unstubAllGlobals();
});

const hex = (text: string) =>
  xdr.encodeBytes(new TextEncoder().encode(text), "hex");

const edited = (edit: (challenge: string) => string) =>
  xdr.encodeBytes(
    xdr.decodeBytes(
      edit(xdr.encodeBytes(xdr.decodeBytes(challenge, "base64"), "hex")),
      "hex",
    ),
    "base64",
  );

const replaced = (from: string, to: string) =>
  edited((bytes) => bytes.replaceAll(hex(from), hex(to)));

const replacedForOwner = (from: string, to: string) =>
  edited((bytes) => bytes.replace(hex(from), hex(to)));

const forgeries = [
  { name: "another account", challenge, signer: otherContract },
  {
    name: "terms the anchor never signed",
    challenge: replaced(
      "8972f43a-2654-4a7c-9063-c7c5898c7657",
      "8972f43a-2654-4a7c-9063-c7c5898c7650",
    ),
    signer: account,
  },
  {
    name: "a call the owner was not shown",
    challenge: replacedForOwner("web_auth_verify", "web_auth_revoke"),
    signer: account,
  },
];

describe("signing in to the anchor", () => {
  it.effect("accepts the challenge the anchor signed", () =>
    Effect.gen(function* () {
      const { server, unsigned } = yield* readChallenge(challenge, account);

      assert.sameMembers(
        [
          encodeEntries([server, unsigned]),
          encodeEntries([unsigned, server]),
        ].filter((entries) => entries === challenge),
        [challenge],
      );
    }),
  );

  it.effect.each(forgeries)(
    "refuses a challenge for $name",
    ({ challenge: forged, signer }) =>
      Effect.gen(function* () {
        const refusal = yield* Effect.flip(readChallenge(forged, signer));

        assert.deepInclude(refusal, { reason: "authorization" });
      }),
  );
});

const requested = {
  status: "pending_user_transfer_start",
  amount_in: "3",
  amount_in_asset:
    "stellar:USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  amount_out: "2.7",
  amount_out_asset: "iso4217:USD",
  withdraw_anchor_account:
    "GBN4NNCDGJO4XW4KQU3CBIESUJWFVBUZPOKUZHT7W7WRB7CWOA7BXVQF",
  withdraw_memo: "1766975000123",
  withdraw_memo_type: "id",
};

const requests = [
  {
    name: "the pinned account in dollars",
    change: {},
    withdrawal: { memo: 1_766_975_000_123n, amount: 30_000_000n },
  },
  {
    name: "an account nobody pinned",
    change: {
      withdraw_anchor_account:
        "GCHLHDBOKG2JWMJQBTLSL5XG6NO7ESXI2TAQKZXCXWXB5WI2X6W233PR",
    },
    withdrawal: undefined,
  },
  {
    name: "a memo the payment cannot carry",
    change: { withdraw_memo: "rent", withdraw_memo_type: "text" },
    withdrawal: undefined,
  },
  {
    name: "another currency",
    change: { amount_in_asset: "iso4217:USD" },
    withdrawal: undefined,
  },
];

describe("reading what the anchor asks to be paid", () => {
  it.effect.each(requests)(
    "offers the owner only terms it can check: $name",
    ({ change, withdrawal }) =>
      Effect.gen(function* () {
        vi.stubGlobal("fetch", async () =>
          Response.json({ transaction: { ...requested, ...change } }),
        );

        const transfer = yield* readTransfer("token", "id");

        assert.deepStrictEqual(transfer.withdrawal, withdrawal);
      }),
  );
});

const pages = [
  {
    name: "opens the anchor's own form",
    url: "https://anchor-ref-ui-testanchor.stellar.org?token=x",
    opened: "https://anchor-ref-ui-testanchor.stellar.org?token=x",
  },
  {
    name: "refuses a form on another site",
    url: "https://stellar.org.evil.test/form",
    opened: "AnchorUnavailable",
  },
];

describe("starting a transfer", () => {
  it.effect.each(pages)("$name", ({ url, opened }) =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", async () => Response.json({ id: "id", url }));

      const started = yield* startTransfer(
        "token",
        account,
        "deposit",
        "en",
      ).pipe(
        Effect.match({
          onFailure: ({ _tag }): string => _tag,
          onSuccess: (transfer) => transfer.url,
        }),
      );

      assert.strictEqual(started, opened);
    }),
  );
});
