import { Button } from "@delfos/ui/components/button";
import { AmountField, dollars } from "./amount-field";
import { InlineTabs } from "@delfos/ui/components/tabs";
import { Segments } from "@delfos/ui/components/segments";
import { NumberDisplay } from "@delfos/ui/components/surface";
import { ArrowDownRight, ArrowUpRight, Landmark } from "lucide-react";
import { useState, type ReactNode } from "react";
import { m } from "../paraglide/messages.js";
import type { Outcome } from "./market";

function Review({
  action,
  value,
  children,
  tone = "orange",
}: {
  action: string;
  value: number | null;
  children: ReactNode;
  tone?: "orange" | "lavender";
}) {
  const [reviewing, setReviewing] = useState(false);
  const amount = dollars.format(value ?? 0);

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-1">
        <div
          inert={reviewing}
          className={`col-start-1 row-start-1 grid gap-4 transition-opacity duration-move ease-out-quint motion-reduce:transition-none ${reviewing ? "opacity-0" : ""}`}
        >
          {children}
        </div>
        <div
          inert={!reviewing}
          className="col-start-1 row-start-1 grid place-content-center gap-2 text-center transition-opacity duration-press ease-out-quint inert:opacity-0 motion-reduce:transition-none"
        >
          <span className="text-subtitle">{action}</span>
          <span className="text-amount tabular-nums">{amount}</span>
        </div>
      </div>
      <Button
        tone={tone}
        disabled={!value}
        className="h-14 w-full"
        onClick={() => setReviewing(!reviewing)}
      >
        {reviewing ? (
          m.done()
        ) : (
          <span className="grid w-full grid-cols-2 gap-2">
            <span className="text-right">{m.review()}</span>
            <NumberDisplay value={amount} />
          </span>
        )}
      </Button>
      <p className="text-center text-caption text-secondary">{m.demo()}</p>
    </div>
  );
}

export function TradePanel({
  initialOutcome,
  yes,
  round = false,
}: {
  initialOutcome: Outcome;
  yes: number;
  round?: boolean;
}) {
  const [outcome, setOutcome] = useState(initialOutcome);
  const [trade, setTrade] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState<number | null>(25);

  const labels = {
    yes: round ? m.up() : m.yes(),
    no: round ? m.down() : m.no(),
  };

  const action = `${trade === "buy" ? m.buy() : m.sell()} · ${labels[outcome]}`;

  return (
    <Review
      value={amount}
      action={action}
      tone={outcome === "yes" ? "orange" : "lavender"}
    >
      <InlineTabs
        label={m.trade()}
        options={[
          { value: "buy", label: m.buy() },
          { value: "sell", label: m.sell() },
        ]}
        value={trade}
        onChange={setTrade}
      >
        <Segments
          label={m.outcome()}
          variant="choice"
          options={[
            {
              value: "yes",
              label: (
                <>
                  {round && <ArrowUpRight size={20} />}
                  {labels.yes}
                  <span className="ml-auto">{yes}¢</span>
                </>
              ),
            },
            {
              value: "no",
              label: (
                <>
                  {round && <ArrowDownRight size={20} />}
                  {labels.no}
                  <span className="ml-auto">{100 - yes}¢</span>
                </>
              ),
            },
          ]}
          value={outcome}
          onChange={setOutcome}
        />
        <AmountField
          label={m.amount()}
          value={amount}
          onChange={setAmount}
          presets={[5, 10, 25]}
        />
        <div className="flex justify-between border-t border-hairline pt-3 text-caption text-secondary tabular-nums">
          <span>{m.available()}</span>$248.50
        </div>
      </InlineTabs>
    </Review>
  );
}

export function CashPanel({ withdraw = false }: { withdraw?: boolean }) {
  const [amount, setAmount] = useState<number | null>(100);

  return (
    <Review value={amount} action={withdraw ? m.cash_out() : m.add_cash()}>
      <AmountField
        large
        label={m.amount()}
        value={amount}
        onChange={setAmount}
        presets={[25, 50, 100, 200]}
      />
      <div className="flex items-center gap-3 border-y border-dashed border-hairline py-6">
        <Landmark className="size-11 rounded-full bg-market-up p-2 text-on-color" />
        <div className="text-button">
          {withdraw ? m.to_bank() : m.bank()}
          <p className="mt-1 text-caption text-secondary">{m.account()}</p>
        </div>
      </div>
    </Review>
  );
}
