import { createFileRoute } from "@tanstack/react-router";

import { OnStellar } from "../markets/on-stellar";
import { m } from "../paraglide/messages.js";

export const Route = createFileRoute("/_product/stellar")({
  head: () => ({ meta: [{ title: m.on_stellar() }] }),
  component: OnStellar,
});
