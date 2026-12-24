import { CENT, dollarAmount } from "@delfos/account/dollars";

import type { TradeIntent } from "@delfos/account/trade";

import { m } from "../paraglide/messages.js";

export const outcomeLabels = { Yes: m.yes, No: m.no };

export const opposite = { Yes: "No", No: "Yes" } as const;

export function dollars(amount: bigint, rounding: "up" | "down" = "down") {
  if (amount > 0n && amount < CENT) return "<$0.01";

  return "$" + dollarAmount(amount, rounding);
}

export function tradeLabel({ action, outcome, amount, minOut }: TradeIntent) {
  return action === "buy"
    ? m.buy_for({
        outcome: outcomeLabels[outcome](),
        amount: dollars(amount, "up"),
      })
    : m.sell_for({ amount: dollars(minOut) });
}
