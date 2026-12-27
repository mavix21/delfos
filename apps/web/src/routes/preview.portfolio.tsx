import { createFileRoute } from "@tanstack/react-router";

import { Portfolio } from "../preview/portfolio";

export const Route = createFileRoute("/preview/portfolio")({
  component: Portfolio,
});
