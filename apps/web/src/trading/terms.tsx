import { CENT } from "@delfos/account/dollars";
import type { TradeIntent } from "@delfos/account/trade";
import { SkeletonText } from "@delfos/ui/components/loading";
import { Badge } from "@delfos/ui/components/surface";

import { m } from "../paraglide/messages.js";
import { dollars, opposite, outcomeLabels } from "./amounts";
import type { Offer } from "./offer";

const HUNDRED_DOLLARS = 10_000n * CENT;

export function Terms({
  order: { action, outcome, amount },
  offer,
  held,
  isExpired,
}: {
  order: Pick<TradeIntent, "action" | "outcome" | "amount">;
  offer: Offer | undefined;
  held: bigint;
  isExpired: boolean;
}) {
  const buy = action === "buy";
  const label = outcomeLabels[outcome]();
  const minOut = offer?.intent.minOut ?? 0n;
  const gain = buy ? minOut - amount : 0n;

  return (
    <dl
      className={`grid gap-3 text-secondary transition-opacity duration-quick ease-out-expo motion-reduce:transition-none ${isExpired ? "opacity-50" : ""}`}
    >
      <div className="flex min-h-9 items-center justify-between gap-2 text-primary">
        <dt>{buy ? m.if_wins({ outcome: label }) : m.net_sale()}</dt>
        <dd className="flex grow items-center justify-end gap-2 text-headline">
          {gain > 0n && (
            <span
              className={`flex ${minOut < HUNDRED_DOLLARS ? "" : "max-compact:hidden"}`}
            >
              <Badge tone="gain">+{dollars(gain)}</Badge>
            </span>
          )}
          <SkeletonText filler="00.00">
            {offer && <span data-testid="proceeds">{dollars(minOut)}</span>}
          </SkeletonText>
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
        <dd className="grow text-right">
          <SkeletonText filler="$0.00">
            {offer && dollars(offer.fee, "up")}
          </SkeletonText>
        </dd>
      </div>
    </dl>
  );
}
