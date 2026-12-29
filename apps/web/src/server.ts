import { Ledger } from "@delfos/account/ledger";
import { AccountRelease, isRelyingPartyOrigin } from "@delfos/account/release";
import { INDEX_PATH, indexResponse } from "@delfos/indexer/api";
import { SPONSORSHIP_PATH, SponsorshipGate } from "@delfos/relayer/gate";
import {
  challengePage,
  turnstile,
  type WorkerEnv,
} from "@delfos/relayer/settings";
import handler from "@tanstack/react-start/server-entry";
import { Effect, Option, Schema } from "effect";

import { paraglideMiddleware } from "./paraglide/server.js";

interface RequestLifetime {
  waitUntil(work: Promise<Response | void>): void;
}

interface AppNamespace {
  getByName(
    name: string,
    options: { readonly locationHint: "enam" },
  ): { fetch(request: Request): Promise<Response> };
}

interface AppEnv extends WorkerEnv {
  readonly APP: AppNamespace;
}

const relyingParty = Schema.decodeUnknownOption(
  AccountRelease.fields.relyingPartyId,
);

const gate = new SponsorshipGate({
  ledger: Ledger.testnet,
  acceptsLocalhost: import.meta.env.DEV,
});

export default {
  fetch(request: Request, env: AppEnv) {
    const { origin } = new URL(request.url);
    const widget = turnstile(env);

    if (Option.isSome(widget) && origin === "https://" + widget.value.host) {
      return challengePage(request, widget.value);
    }

    const rp = relyingParty(env.RELYING_PARTY_ID);

    if (
      Option.isNone(rp) ||
      !isRelyingPartyOrigin({ relyingPartyId: rp.value }, origin)
    ) {
      return new Response(null, { status: 404 });
    }

    return env.APP.getByName("app", { locationHint: "enam" }).fetch(request);
  },
};

export class App {
  constructor(
    private readonly lifetime: RequestLifetime,
    private readonly env: WorkerEnv,
  ) {}

  fetch(request: Request) {
    const { pathname } = new URL(request.url);

    if (pathname.startsWith(INDEX_PATH)) {
      return Effect.runPromise(
        indexResponse(request, this.env.DATABASE_URL).pipe(
          Effect.provide(Ledger.testnet),
        ),
      );
    }

    if (pathname.startsWith(SPONSORSHIP_PATH)) {
      const answered = Effect.runPromise(gate.fetch(request, this.env));

      this.lifetime.waitUntil(answered);
      this.lifetime.waitUntil(
        answered.then(() => Effect.runPromise(gate.report(this.env))),
      );
      this.lifetime.waitUntil(
        answered.then(() => Effect.runPromise(gate.fundUnpaid(this.env))),
      );

      return answered;
    }

    return signingPage(request);
  }
}

async function signingPage(request: Request) {
  const nonce = crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set("x-script-nonce", nonce);
  const page = new Request(request, { headers });
  const response = await paraglideMiddleware(page, () => handler.fetch(page));

  const scripts = import.meta.env.DEV
    ? "'self' 'unsafe-inline'"
    : `'nonce-${nonce}' 'strict-dynamic'`;

  response.headers.set(
    "Content-Security-Policy",
    `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org https://testanchor.stellar.org; base-uri 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'`,
  );
  response.headers.set(
    "Permissions-Policy",
    "publickey-credentials-create=(self), publickey-credentials-get=(self)",
  );
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");

  return response;
}
