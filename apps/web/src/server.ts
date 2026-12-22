import { Ledger } from "@delfos/account/ledger";
import { SPONSORSHIP_PATH, SponsorshipGate } from "@delfos/relayer/gate";
import { Onboarding } from "@delfos/relayer/onboarding";
import type { WorkerEnv } from "@delfos/relayer/settings";
import handler from "@tanstack/react-start/server-entry";
import { Effect } from "effect";

import { paraglideMiddleware } from "./paraglide/server.js";

interface RequestLifetime {
  waitUntil(work: Promise<Response | void>): void;
}

const gate = new SponsorshipGate({
  ledger: Ledger.testnet,
  onboarding: Onboarding.closed,
  acceptsLocalhost: import.meta.env.DEV,
});

export default {
  fetch(request: Request, env: WorkerEnv, lifetime: RequestLifetime) {
    const { pathname } = new URL(request.url);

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

    return paraglideMiddleware(request, () => handler.fetch(request));
  },
};
