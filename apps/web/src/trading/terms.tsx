import { CENT } from "@delfos/account/dollars";
import { Badge } from "@delfos/ui/components/surface";

import { m } from "../paraglide/messages.js";
import { dollars, opposite, outcomeLabels } from "./amounts";
import type { Offer } from "./offer";

const HUNDRED_DOLLARS = 10_000n * CENT;

export function Terms({
  offer: { intent, fee },
  held,
  isExpired,
}: {
  offer: Offer;
  held: bigint;
  isExpired: boolean;
}) {
  const { action, outcome, amount, minOut } = intent;
  const buy = action === "buy";
  const label = outcomeLabels[outcome]();
  const gain = buy ? minOut - amount : 0n;

  return (
    <dl
      className={`grid gap-3 text-secondary transition-opacity duration-quick ease-out-expo motion-reduce:transition-none ${isExpired ? "opacity-50" : ""}`}
    >
      <div className="flex min-h-9 items-center justify-between gap-2 text-primary">
        <dt>{buy ? m.if_wins({ outcome: label }) : m.net_sale()}</dt>
        <dd className="flex items-center gap-2 text-headline">
          {gain > 0n && (
            <span
              className={`flex ${minOut < HUNDRED_DOLLARS ? "" : "max-compact:hidden"}`}
            >
              <Badge tone="gain">+{dollars(gain)}</Badge>
            </span>
          )}
          <span data-testid="proceeds">{dollars(minOut)}</span>
        </dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>
          {buy
            ? m.lose_if({ outcome: outcomeLabels[opposite[outcome]]() })
            : m.if_wins_too({ outcome: label })}
        </dt>
        <dd data-testid="at-stake">{dollars(buy ? amount : held - amount)}</dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>{m.included_fee()}</dt>
        <dd>{dollars(fee, "up")}</dd>
      </div>
    </dl>
  );
}
