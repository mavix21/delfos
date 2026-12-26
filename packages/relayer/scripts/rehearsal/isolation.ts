import { resolve4, resolve6 } from "node:dns/promises";

import { Effect } from "effect";

import { passed, requireThat } from "./report.ts";

const ASSOCIATIONS = [
  "/.well-known/webauthn",
  "/.well-known/apple-app-site-association",
  "/apple-app-site-association",
  "/.well-known/assetlinks.json",
];

const OTHER_PORTS = [
  "http://:80",
  "http://:8080",
  "https://:8443",
  "https://:2053",
  "https://:2083",
  "https://:2087",
  "https://:2096",
];

const PROTECTIONS = {
  "content-security-policy": ["frame-ancestors 'none'", "'strict-dynamic'"],
  "permissions-policy": [
    "publickey-credentials-create=(self)",
    "publickey-credentials-get=(self)",
  ],
};

const visit = (url: string) =>
  Effect.tryPromise(() =>
    fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5_000) }),
  );

const answers = (url: string, isAnswer: (status: number) => boolean) =>
  visit(url).pipe(
    Effect.map(({ status }) => isAnswer(status)),
    Effect.orElseSucceed(() => false),
  );

const isFound = (status: number) => status < 400;

const isService = (status: number) =>
  status < 300 || (status >= 400 && status < 500);

const resolves = (name: string) =>
  Effect.promise(() =>
    Promise.any([resolve4(name), resolve6(name)]).then(
      () => true,
      () => false,
    ),
  );

export const verifyIsolation = Effect.fn("verifyIsolation")(function* (
  host: string,
) {
  const page = yield* visit(`https://${host}/`);

  for (const [header, expected] of Object.entries(PROTECTIONS)) {
    const sent = page.headers.get(header) ?? "";

    yield* requireThat(
      `${header} protects the signing page`,
      page.ok && expected.every((directive) => sent.includes(directive)),
      `${page.status} ${sent}`,
    );
  }

  for (const path of ASSOCIATIONS) {
    yield* requireThat(
      "no related origin or app shares the passkeys",
      !(yield* answers(`https://${host}${path}`, isFound)),
      path,
    );
  }

  for (const port of OTHER_PORTS) {
    const url = port.replace("//:", `//${host}:`);

    yield* requireThat(
      "no other service answers on the signing host",
      !(yield* answers(url, isService)),
      url,
    );
  }

  const child = `${crypto.randomUUID()}.${host}`;

  yield* requireThat(
    "no wildcard record covers a child host",
    !(yield* resolves(child)),
    child,
  );

  yield* passed("the signing host stands alone", {
    host,
    remaining:
      "Confirm in the DNS zone that no named child host exists and that only Delfos controls this one",
  });
});
