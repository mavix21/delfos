import type { TradedRound } from "@delfos/account/round";
import { Badge } from "@delfos/ui/components/surface";
import { Check } from "lucide-react";

import bitcoin from "../assets/bitcoin.svg";
import { m } from "../paraglide/messages.js";
import { dollars } from "./amounts";

const UNKNOWN = "–";

export const resultLabels = {
  Yes: m.yes,
  No: m.no,
  Void: m.canceled,
};

function headline({ result, payout }: TradedRound) {
  if (result === null) return m.checking_result();

  if (result === "Void") return m.money_back();

  return payout > 0n ? m.you_won() : m.not_won();
}

export function lastRoundLabel({ result, payout, isPaid }: TradedRound) {
  const amount = dollars(payout);

  if (result === null) return m.last_round_checking();

  if (payout === 0n) return m.last_round_lost();

  if (result === "Void")
    return isPaid
      ? m.last_round_returned({ amount })
      : m.last_round_returning({ amount });

  return isPaid
    ? m.last_round_won({ amount })
    : m.last_round_winning({ amount });
}

export function RoundResult({ round }: { round: TradedRound }) {
  const { result, payout, isPaid } = round;

  return (
    <div className="col-start-1 row-start-1 grid content-start gap-6 pt-6 text-body tabular-nums nav:content-center nav:pt-0">
      <div
        role="status"
        className="grid justify-items-center gap-2 text-center"
      >
        <img src={bitcoin} width="36" height="36" alt="" />
        <p className="text-caption text-secondary">{m.btc_question()}</p>
        <p className="text-amount" data-testid="payout">
          {result ? dollars(payout) : UNKNOWN}
        </p>
        <p className="text-button">{headline(round)}</p>
      </div>
      <dl className="grid gap-3 border-t border-dashed border-hairline pt-6">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <dt className="text-secondary">{m.result()}</dt>
          <dd>{result ? resultLabels[result]() : UNKNOWN}</dd>
        </div>
        <div className="flex min-h-7 items-center justify-between gap-2">
          <dt className="text-secondary">{m.your_money()}</dt>
          <dd>
            {payout > 0n ? (
              <Badge tone={isPaid ? "gain" : "warm"}>
                {isPaid && <Check size={16} className="mr-1" />}
                {isPaid ? m.cash_added() : m.on_way()}
              </Badge>
            ) : (
              UNKNOWN
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
