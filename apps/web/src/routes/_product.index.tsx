import { createFileRoute } from "@tanstack/react-router";

import { Live } from "../markets/live";

export const Route = createFileRoute("/_product/")({
  component: Live,
});
