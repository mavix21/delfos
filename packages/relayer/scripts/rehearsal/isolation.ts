import { resolve4, resolve6 } from "node:dns/promises";

import { Effect, Option, Result, Schema } from "effect";

import { leftOpen, passed, requireThat } from "./report.ts";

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

type Finding = "found" | "absent" | "unclear";

const REFUSED = "ECONNREFUSED";

const NO_RECORD = ["ENOTFOUND", "ENODATA"];

const NOT_FOUND = [404, 410];

class ProbeUnanswered extends Schema.TaggedError<ProbeUnanswered>()(
  "ProbeUnanswered",
  { probe: Schema.String, code: Schema.String },
) {
  override get message() {
    return `${this.probe} gave no answer: ${this.code}`;
  }
}

const Coded = Schema.Struct({ code: Schema.String });

const codeOf = Schema.decodeUnknownOption(Coded);

const attempt = <A>(probe: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new ProbeUnanswered({
        probe,
        code: Option.match(codeOf(cause), {
          onNone: () => "unknown",
          onSome: ({ code }) => code,
        }),
      }),
  });

const visit = (url: string) =>
  attempt(url, () =>
    fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5_000) }),
  );

const isRedirect = (status: number) => status >= 300 && status < 400;

const association = (url: string) =>
  visit(url).pipe(
    Effect.map(({ status }): Finding => {
      if (status < 400) return "found";

      return NOT_FOUND.includes(status) ? "absent" : "unclear";
    }),
    Effect.orElseSucceed((): Finding => "unclear"),
  );

const service = (url: string, host: string) =>
  visit(url).pipe(
    Effect.map(({ status, headers }): Finding => {
      if (status >= 500) return "unclear";

      const leadsHome =
        isRedirect(status) &&
        headers.get("location")?.startsWith(`https://${host}/`);

      return leadsHome ? "absent" : "found";
    }),
    Effect.catchTag("ProbeUnanswered", ({ code }) =>
      Effect.succeed<Finding>(code === REFUSED ? "absent" : "unclear"),
    ),
  );

const record = (name: string) =>
  Effect.forEach([resolve4, resolve6], (resolve) =>
    attempt(name, () => resolve(name)).pipe(
      Effect.as<Finding>("found"),
      Effect.catchTag("ProbeUnanswered", ({ code }) =>
        Effect.succeed<Finding>(
          NO_RECORD.includes(code) ? "absent" : "unclear",
        ),
      ),
    ),
  ).pipe(
    Effect.map(
      (findings): Finding =>
        findings.find((finding) => finding === "found") ??
        findings.find((finding) => finding === "unclear") ??
        "absent",
    ),
  );

export const verifyIsolation = Effect.fn("verifyIsolation")(function* (
  host: string,
) {
  yield* verifyProtections(host);

  const child = `${crypto.randomUUID()}.${host}`;

  yield* requireAbsent(
    "no related origin or app shares the passkeys",
    ASSOCIATIONS.map((path) => `https://${host}${path}`),
    association,
  );
  yield* requireAbsent(
    "no other service answers on the signing host",
    OTHER_PORTS.map((port) => port.replace("//:", `//${host}:`)),
    (url) => service(url, host),
  );
  yield* requireAbsent(
    "no wildcard record covers a child host",
    [child],
    record,
  );
  yield* leftOpen(
    "exclusive control of the signing host",
    "confirm in the DNS zone that no child host exists and that only Delfos controls this one",
  );
});

const verifyProtections = Effect.fn("verifyProtections")(function* (
  host: string,
) {
  const check = "the signing page sends its protections";
  const page = yield* Effect.result(visit(`https://${host}/`));

  if (Result.isFailure(page)) {
    return yield* leftOpen(check, page.failure.message);
  }

  const { ok, status, headers } = page.success;

  if (status >= 500) return yield* leftOpen(check, `${host} sent ${status}`);

  for (const [header, expected] of Object.entries(PROTECTIONS)) {
    const sent = headers.get(header) ?? "";

    yield* requireThat(
      `${header} protects the signing page`,
      ok && expected.every((directive) => sent.includes(directive)),
      `${status} ${sent}`,
    );
  }

  yield* passed(check, { host });
});

const requireAbsent = Effect.fn("requireAbsent")(function* (
  check: string,
  targets: ReadonlyArray<string>,
  probe: (target: string) => Effect.Effect<Finding>,
) {
  const probes = yield* Effect.forEach(
    targets,
    (target) => Effect.map(probe(target), (finding) => ({ target, finding })),
    { concurrency: "unbounded" },
  );

  const named = (finding: Finding) =>
    probes
      .filter((probed) => probed.finding === finding)
      .map(({ target }) => target)
      .join(", ");

  const found = named("found");
  const unclear = named("unclear");

  yield* requireThat(check, found === "", found);

  yield* unclear
    ? leftOpen(check, `no clear answer from ${unclear}`)
    : passed(check, { targets });
});
