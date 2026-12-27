import { createFileRoute } from "@tanstack/react-router";

import { Portfolio } from "../markets/portfolio";
import { m } from "../paraglide/messages.js";

export const Route = createFileRoute("/_product/portfolio")({
  head: () => ({ meta: [{ title: m.portfolio() + " · Delfos" }] }),
  component: Portfolio,
});
