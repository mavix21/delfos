import type { TradeIntent } from "@delfos/account/trade";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";

export const outcomeTones = { Yes: "orange", No: "lavender" } as const;

const fills = { Yes: "bg-market-up", No: "bg-market-down" };

export function OutcomeMark({ outcome }: { outcome: TradeIntent["outcome"] }) {
  const Arrow = outcome === "Yes" ? ArrowUpRight : ArrowDownRight;

  return (
    <span
      className={`grid size-12 place-items-center rounded-full text-on-color ${fills[outcome]}`}
    >
      <Arrow size={28} aria-hidden="true" />
    </span>
  );
}
