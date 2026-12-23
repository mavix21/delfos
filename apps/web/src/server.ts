import { Ledger } from "@delfos/account/ledger";
import { SPONSORSHIP_PATH, SponsorshipGate } from "@delfos/relayer/gate";
import {
  challengePage,
  turnstile,
  type WorkerEnv,
} from "@delfos/relayer/settings";
import handler from "@tanstack/react-start/server-entry";
import { Effect, Option } from "effect";

import { paraglideMiddleware } from "./paraglide/server.js";

interface RequestLifetime {
  waitUntil(work: Promise<Response | void>): void;
}

const gate = new SponsorshipGate({
  ledger: Ledger.testnet,
  acceptsLocalhost: import.meta.env.DEV,
});

export default {
  fetch(request: Request, env: WorkerEnv, lifetime: RequestLifetime) {
    const { pathname, origin, hostname } = new URL(request.url);
    const widget = turnstile(env);

    if (Option.isSome(widget) && origin === "https://" + widget.value.host) {
      return challengePage(request, widget.value);
    }

    if (
      hostname !== "localhost" &&
      origin !== "https://" + env.RELYING_PARTY_ID
    ) {
      return new Response(null, { status: 404 });
    }

    if (pathname === "/api/trader") {
      return new Response(null, {
        status: 204,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (pathname.startsWith(SPONSORSHIP_PATH)) {
      const answered = Effect.runPromise(gate.fetch(request, env));

      lifetime.waitUntil(answered);
      lifetime.waitUntil(
        answered.then(() => Effect.runPromise(gate.report(env))),
      );

      return answered;
    }

    return signingPage(request);
  },
};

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
    `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org; base-uri 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'self'`,
  );
  response.headers.set(
    "Permissions-Policy",
    "publickey-credentials-create=(self), publickey-credentials-get=(self)",
  );
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");

  return response;
}
