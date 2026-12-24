import { Badge } from "@delfos/ui/components/surface";
import { useEffect, useRef } from "react";

import { m } from "../paraglide/messages.js";
import { dollars, opposite, outcomeLabels } from "./amounts";
import type { Offer } from "./offer";
import type { Pick } from "./pick";

const UNPRICED = "–";

export function Terms({
  pick: { action, outcome },
  offer,
  held,
  isExpired,
}: {
  pick: Pick;
  offer: Offer | undefined;
  held: bigint;
  isExpired: boolean;
}) {
  const terms = useRef<HTMLDListElement>(null);
  const buy = action === "buy";
  const label = outcomeLabels[outcome]();
  const intent = offer?.intent;
  const gain = buy && intent ? intent.minOut - intent.amount : 0n;

  useEffect(() => {
    if (offer) terms.current?.scrollIntoView({ block: "nearest" });
  }, [offer]);

  return (
    <dl
      ref={terms}
      className={`grid gap-3 border-t border-hairline pt-4 text-caption text-secondary tabular-nums transition-opacity duration-quick ease-out-expo motion-reduce:transition-none max-nav:scroll-mb-32 ${isExpired ? "opacity-50" : ""}`}
    >
      <div className="flex min-h-8 items-center justify-between gap-2 text-primary">
        <dt>{buy ? m.if_wins({ outcome: label }) : m.net_sale()}</dt>
        <dd className="flex items-center gap-2 text-headline">
          {gain > 0n && <Badge tone="gain">+{dollars(gain)}</Badge>}
          <span data-testid="proceeds">
            {intent ? dollars(intent.minOut) : UNPRICED}
          </span>
        </dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>
          {buy
            ? m.lose_if({ outcome: outcomeLabels[opposite[outcome]]() })
            : m.if_wins_too({ outcome: label })}
        </dt>
        <dd data-testid="at-stake">
          {intent
            ? dollars(buy ? intent.amount : held - intent.amount)
            : UNPRICED}
        </dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>{m.included_fee()}</dt>
        <dd>{offer ? dollars(offer.fee, "up") : UNPRICED}</dd>
      </div>
    </dl>
  );
}
