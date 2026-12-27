import { createFileRoute } from "@tanstack/react-router";

import { NotFound } from "../components/not-found";
import { contract } from "../markets/contract";
import { RoundPage } from "../markets/round";
import { m } from "../paraglide/messages.js";

export const Route = createFileRoute("/_product/rounds/$round")({
  params: { parse: ({ round }) => ({ round: contract(round) }) },
  head: () => ({ meta: [{ title: m.round_details() + " · Delfos" }] }),
  notFoundComponent: NotFound,
  component: Round,
});

function Round() {
  const { round } = Route.useParams();

  return <RoundPage key={round} market={round} />;
}
