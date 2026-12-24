import { CENT, dollarAmount } from "@delfos/account/dollars";

import { m } from "../paraglide/messages.js";

export const outcomeLabels = { Yes: m.yes, No: m.no };

export const opposite = { Yes: "No", No: "Yes" } as const;

export function dollars(amount: bigint, rounding: "up" | "down" = "down") {
  if (amount > 0n && amount < CENT) return "<$0.01";

  return "$" + dollarAmount(amount, rounding);
}
