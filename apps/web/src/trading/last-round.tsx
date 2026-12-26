import type { TradedRound } from "@delfos/account/round";
import { SkeletonText } from "@delfos/ui/components/loading";

import { m } from "../paraglide/messages.js";
import { dollars } from "./amounts";

export function LastRound({
  round: { result, payout, isPaid },
}: {
  round: TradedRound;
}) {
  const amount = dollars(payout);

  if (result === null)
    return (
      <>
        {m.last_round()}{" "}
        <SkeletonText filler="00.00" label={m.checking_result()} />
      </>
    );

  if (payout === 0n) return m.last_round_lost();

  if (result === "Void")
    return isPaid
      ? m.last_round_returned({ amount })
      : m.last_round_returning({ amount });

  return isPaid
    ? m.last_round_won({ amount })
    : m.last_round_winning({ amount });
}
