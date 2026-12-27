import { createFileRoute } from "@tanstack/react-router";

import { MatchPage } from "../markets/match-page";
import { NotFound } from "../components/not-found";
import { contract } from "../markets/contract";

export const Route = createFileRoute("/_product/markets/$match")({
  params: { parse: ({ match }) => ({ match: contract(match) }) },
  head: () => ({
    meta: [{ title: "Premier League · Delfos" }],
    links: [{ rel: "expect", href: "#trade", blocking: "render" }],
  }),
  notFoundComponent: NotFound,
  component: MatchPage,
});
