import { AccountRelease, LOCAL_RELYING_PARTY } from "@delfos/account/release";
import { Effect, Option, Redacted, Schema } from "effect";

import { GateClosed, RequestRejected } from "../errors.ts";
import type { WorkerEnv } from "./settings.ts";

const ACTION = "register";
const SERVICE = "https://challenges.cloudflare.com";

const Host = AccountRelease.fields.relyingPartyId.check(
  Schema.makeFilter((host) => host !== LOCAL_RELYING_PARTY),
);

const Widget = Schema.Struct({
  RELYING_PARTY_ID: Host,
  TURNSTILE_HOST: Host,
  TURNSTILE_SITE_KEY: Schema.String.check(Schema.isPattern(/^[\w-]+$/)),
  TURNSTILE_SECRET: Schema.NonEmptyString,
});

const Result = Schema.fromJsonString(
  Schema.Struct({
    success: Schema.Literal(true),
    hostname: Schema.String,
    action: Schema.Literal(ACTION),
    cdata: Schema.String,
  }),
);

export function turnstile(env: WorkerEnv) {
  return Schema.decodeUnknownOption(Widget)(env).pipe(
    Option.filter(
      ({ RELYING_PARTY_ID: rp, TURNSTILE_HOST: host }) =>
        host !== rp && !host.endsWith("." + rp),
    ),
    Option.map((widget) => ({
      host: widget.TURNSTILE_HOST,
      siteKey: widget.TURNSTILE_SITE_KEY,
      secret: Redacted.make(widget.TURNSTILE_SECRET),
      returnTo: "https://" + widget.RELYING_PARTY_ID + "/",
    })),
  );
}

export type Turnstile = Option.Option.Value<ReturnType<typeof turnstile>>;

export const verifyToken = Effect.fn("verifyToken")(function* (
  widget: Turnstile,
  registrationId: string,
  token: string,
) {
  const response = yield* Effect.tryPromise({
    try: async (signal) => {
      const result = await fetch(SERVICE + "/turnstile/v0/siteverify", {
        method: "POST",
        signal,
        redirect: "manual",
        body: new URLSearchParams({
          secret: Redacted.value(widget.secret),
          response: token,
        }),
      });

      if (!result.ok) throw new GateClosed();

      return result.text();
    },
    catch: () => new GateClosed(),
  });

  const verified = Schema.decodeOption(Result)(response);

  if (
    !Option.exists(
      verified,
      ({ hostname, cdata }) =>
        hostname === widget.host && cdata === registrationId,
    )
  ) {
    return yield* new RequestRejected({ reason: "registration" });
  }
});

export function challengePage(request: Request, widget: Turnstile) {
  const url = new URL(request.url);

  const id = Schema.decodeUnknownOption(Schema.String.check(Schema.isUUID()))(
    url.searchParams.get("id"),
  );

  if (
    request.method !== "GET" ||
    url.pathname !== "/verify" ||
    Option.isNone(id)
  ) {
    return new Response(null, { status: 404 });
  }

  const nonce = crypto.randomUUID();

  return new Response(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Delfos</title>
<body><main><div class="cf-turnstile" data-sitekey="${widget.siteKey}" data-action="${ACTION}" data-cdata="${id.value}" data-callback="complete"></div>
<a href="${widget.returnTo}">Delfos</a></main>
<script nonce="${nonce}">function complete(token){location.replace("${widget.returnTo}#"+new URLSearchParams({registrationId:"${id.value}",token}))}</script>
<script src="${SERVICE}/turnstile/v0/api.js" async defer></script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Permissions-Policy":
          "publickey-credentials-create=(), publickey-credentials-get=()",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' ${SERVICE}; frame-src ${SERVICE}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}
