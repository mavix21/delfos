import { createFileRoute } from "@tanstack/react-router";

import { marketSearch } from "../components/market-search";
import { Preview } from "../preview/preview";

export const Route = createFileRoute("/preview")({
  validateSearch: marketSearch,
  head: () => ({
    meta: [{ title: "Preview · Delfos" }],
    links: [{ rel: "expect", href: "#content", blocking: "render" }],
  }),
  component: Preview,
});
