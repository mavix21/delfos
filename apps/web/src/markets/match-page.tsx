import { Button } from "@delfos/ui/components/button";
import { Link } from "@tanstack/react-router";

import { EmptyState, TradePage } from "../components/layout";
import { m } from "../paraglide/messages.js";
import { useProduct } from "../product";
import { MatchHero } from "./match";
import { MatchSteps } from "./match-steps";
import { useChart } from "./probability";

export function MatchPage() {
  const { live, receipt, isUnavailable, panel, through } = useProduct();
  const chart = useChart(receipt?.market ?? null, through);

  if (isUnavailable)
    return (
      <EmptyState message={m.match_unavailable()}>
        <Button render={<Link to="/markets" />}>{m.back_markets()}</Button>
      </EmptyState>
    );

  return (
    <TradePage>
      <MatchHero receipt={receipt} now={live.now} snapshot={chart} />
      {panel}
      <div className="grid grid-cols-1 gap-4 nav:col-span-7 nav:gap-8">
        <MatchSteps receipt={receipt} now={live.now} />
      </div>
    </TradePage>
  );
}
