import { Button } from "@delfos/ui/components/button";
import { SkeletonText, Spinner } from "@delfos/ui/components/loading";
import { Dialog } from "@delfos/ui/components/overlays";
import { MonitorSmartphone } from "lucide-react";

import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels, tradeLabel } from "./amounts";
import type { AccountView } from "./offer";

const outcomes = ["Yes", "No"] as const;

export function Cash({
  showHoldings,
  view,
  unread,
  credit,
  isCrediting,
  onForget,
}: {
  showHoldings: boolean;
  view: AccountView | undefined;
  unread: string | undefined;
  credit: string | undefined;
  isCrediting: boolean;
  onForget: () => Promise<void>;
}) {
  const balances = view?.balances;

  const activity = view?.unsettled ? tradeLabel(view.unsettled) : credit;

  const isWorking = Boolean(view?.unsettled) || isCrediting;

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <dl className="flex gap-4 tabular-nums">
          <div>
            <dt>{m.cash()}</dt>
            <dd
              data-testid="cash"
              className="min-w-16 text-subtitle text-primary"
            >
              <SkeletonText filler="00.00" label={m.reading_cash()}>
                {balances && dollars(balances.cash)}
              </SkeletonText>
            </dd>
          </div>
          {showHoldings &&
            balances &&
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
      <p role="status" className="flex min-h-11 items-center gap-2">
        {!unread && activity && isWorking && <Spinner size={14} />}
        {unread ??
          (isCrediting && credit && !view?.unsettled ? (
            <SkeletonText filler={credit} label={credit} />
          ) : (
            activity
          ))}
      </p>
    </>
  );
}
