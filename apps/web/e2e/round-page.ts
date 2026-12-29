import {
  browserTrader,
  NOW,
  quotedTrade,
  release,
  RP_ID,
} from "@delfos/account/test/trades";
import type { SignedTerms, TradeIntent } from "@delfos/account/trade";
import {
  QuoteBody,
  SponsorshipAnswer,
  TradeBody,
} from "@delfos/relayer/answer";
import { expect, type Page } from "@playwright/test";
import { Schema } from "effect";
import { toCrossJSON } from "seroval";

export const origin = "https://" + RP_ID;

const accountKey = "stellar-testnet";

const { Browser, Owner, Pending, Quoted, Unsettled } = SponsorshipAnswer.cases;

const encodeAnswer = Schema.encodeSync(SponsorshipAnswer);

const decodeQuote = Schema.decodeUnknownSync(Schema.fromJsonString(QuoteBody));

const decodeTrade = Schema.decodeUnknownSync(Schema.fromJsonString(TradeBody));

const recordOf = ({ action, amount }: TradeIntent) => `${action} ${amount}`;

function quoteFor({ order }: typeof QuoteBody.Type) {
  const { fee, intent } = quotedTrade(order.action).quoted;
  const quoted = { ...intent, ...order };

  return Quoted.make({ record: recordOf(quoted), intent: quoted, fee });
}

export const opaque = () =>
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

export async function storedAccounts(page: Page) {
  const { origins } = await page.context().storageState({ indexedDB: true });

  return origins.find((entry) => entry.origin === origin);
}

export const rememberInAnotherTab = (page: Page, account: string) =>
  storeInAnotherTab(page, [[accountKey, account]]);

export async function storeInAnotherTab(
  page: Page,
  entries: Array<[string, string | object]>,
) {
  const tab = await page.context().newPage();
  await tab.route(origin + "/**", (route) => route.fulfill({ body: "" }));
  await tab.goto(origin);
  await tab.evaluate(
    (entries) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("keyval-store");

        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const writing = opening.result.transaction("keyval", "readwrite");

          for (const [key, value] of entries)
            writing.objectStore("keyval").put(value, key);
          writing.onerror = () => reject(writing.error);
          writing.oncomplete = () => resolve();
        };
      }),
    entries,
  );
  await tab.close();
}

export const holding = (...accounts: Array<string>) => ({
  indexedDB: [
    {
      stores: [
        { records: accounts.map((value) => ({ key: accountKey, value })) },
      ],
    },
  ],
});

interface ListedRound {
  readonly market: string | null;
  readonly end: bigint;
}

export const at = (seconds: number) => new Date((Number(NOW) + seconds) * 1000);

export async function openRound(page: Page, guest = false) {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );

  const publicKey = new Uint8Array(
    await crypto.subtle.exportKey("raw", keys.publicKey),
  );

  const credentialId = crypto.getRandomValues(new Uint8Array(32));

  const {
    evidence,
    finish,
    isAuthorized,
    land,
    landWithdrawal,
    payWinner,
    round,
    rpc,
  } = browserTrader({ credentialId, publicKey });

  if (!guest)
    await page.context().setStorageState(remembering(evidence.account));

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
  let listed: ListedRound = round;
  const submitted = new Map<string, TradeIntent>();

  const landing = (signed: SignedTerms) => Pending.make({ hash: land(signed) });

  const answers: Array<(signed: SignedTerms) => SponsorshipAnswer | null> = [];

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

    if (url.pathname === "/api/sponsorship/browser")
      return route.fulfill({ json: Browser.make({ csrfToken: opaque() }) });

    if (url.pathname === "/api/sponsorship/unsettled")
      return route.fulfill({ json: Unsettled.make({ trade: null }) });

    if (url.pathname === "/api/sponsorship/owner")
      return route.fulfill({
        json: encodeAnswer(Owner.make({ release, creation: evidence })),
      });

    if (url.pathname === "/api/sponsorship/quote")
      return route.fulfill({
        json: encodeAnswer(quoteFor(decodeQuote(route.request().postData()))),
      });

    if (url.pathname === "/api/sponsorship/trade") {
      const { record, intent, authorization } = decodeTrade(
        route.request().postData(),
      );

      expect(record).toBe(recordOf(intent));
      expect(isAuthorized(authorization, intent)).toBe(true);
      submitted.set(authorization, intent);
      const answer = (answers.shift() ?? landing)({ intent, authorization });

      return answer
        ? route.fulfill({ json: encodeAnswer(answer) })
        : route.abort();
    }

    if (url.pathname.startsWith("/_serverFn/"))
      return route.fulfill({
        headers: { "x-tss-serialized": "true" },
        json: toCrossJSON({ result: { round: listed } }),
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

  return {
    account: evidence.account,
    attempts,
    answers,
    finish,
    land,
    landWithdrawal,
    listNext: (market: string | null) => {
      listed = { ...round, market, end: round.end + 300n };
    },
    payWinner,
    device,
    authenticatorId,
    owner,
    submitted: () =>
      [...submitted.values()].map(({ action, outcome, amount }) => ({
        action,
        outcome,
        amount,
      })),
  };
}
