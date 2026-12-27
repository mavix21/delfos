import { createFileRoute } from "@tanstack/react-router";

import { marketSearch } from "../components/market-search";
import { Markets } from "../markets/markets";
import { m } from "../paraglide/messages.js";

export const Route = createFileRoute("/_product/markets/")({
  validateSearch: marketSearch,
  head: () => ({ meta: [{ title: m.markets() + " · Delfos" }] }),
  component: Markets,
});
