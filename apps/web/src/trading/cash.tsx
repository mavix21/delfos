import type { TradeIntent } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { Dialog } from "@delfos/ui/components/overlays";
import { MonitorSmartphone } from "lucide-react";

import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels } from "./amounts";
import type { AccountView } from "./offer";

const outcomes = ["Yes", "No"] as const;

function tradeLabel({ action, outcome, amount, minOut }: TradeIntent) {
  return action === "buy"
    ? m.buy_for({ outcome: outcomeLabels[outcome](), amount: dollars(amount) })
    : m.sell_for({ amount: dollars(minOut) });
}

export function Cash({
  view,
  unread,
  credit,
  onForget,
}: {
  view: AccountView | undefined;
  unread: string | undefined;
  credit: string | undefined;
  onForget: () => Promise<void>;
}) {
  const balances = view?.balances;

  const activity = view?.unsettled
    ? `${tradeLabel(view.unsettled)} · ${m.settling()}`
    : credit;

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <dl className="flex gap-4 tabular-nums">
          <div>
            <dt>{m.cash()}</dt>
            <dd data-testid="cash" className="text-subtitle text-primary">
              {balances ? dollars(balances.cash) : "$ –"}
            </dd>
          </div>
          {balances &&
            outcomes.map(
              (outcome) =>
                balances[outcome] > 0n && (
                  <div key={outcome}>
                    <dt>
                      {m.if_outcome({ outcome: outcomeLabels[outcome]() })}
                    </dt>
                    <dd className="text-subtitle text-primary">
                      {dollars(balances[outcome])}
                    </dd>
                  </div>
                ),
            )}
        </dl>
        <Dialog
          title={m.this_device()}
          closeLabel={m.close()}
          trigger={
            <Button size="icon" tone="ghost" aria-label={m.this_device()}>
              <MonitorSmartphone size={20} />
            </Button>
          }
        >
          <div className="grid gap-4 text-body">
            <p>{m.device_privacy()}</p>
            <p>{m.device_forget()}</p>
            <Button tone="outline" onClick={onForget}>
              {m.forget_device()}
            </Button>
          </div>
        </Dialog>
      </div>
      <p role="status" className="flex min-h-11 items-center">
        {unread ?? (view ? activity : m.reading_cash())}
      </p>
    </>
  );
}
