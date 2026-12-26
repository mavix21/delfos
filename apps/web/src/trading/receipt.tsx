import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Orbit, SkeletonText, Spinner } from "@delfos/ui/components/loading";
import { Detail, Moment } from "@delfos/ui/components/stage";

import { ArrowUpRight, Check } from "lucide-react";
import type { TradeIntent } from "@delfos/account/trade";
import { useEffect, useRef } from "react";

import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels } from "./amounts";
import { scrolling } from "./scrolling";
import { OutcomeMark, outcomeTones } from "./outcome-mark";
import type { Settled } from "./settlement";

const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";

export type ReceiptTrade = {
  account: TradeIntent["market"];
  intent: TradeIntent;
  isMatched: boolean;
  settled?: Settled;
};

function Status({ isMatched, settled }: ReceiptTrade) {
  if (settled)
    return (
      <span key="settled" className="flex items-center">
        <Check size={16} className="mr-1" />
        {m.settled()}
      </span>
    );

  if (isMatched)
    return (
      <span key="matched" className="flex items-center gap-2">
        <Spinner size={14} />
        <span aria-hidden="true">{m.matched()}</span>
        <VisuallyHidden>{m.settling()}</VisuallyHidden>
      </span>
    );

  return <SkeletonText filler={m.settling()} label={m.sending()} />;
}

export function Receipt({
  trade,
  remaining,
}: {
  trade: ReceiptTrade;
  remaining: bigint | undefined;
}) {
  const { intent, settled } = trade;
  const receipt = useRef<HTMLDivElement>(null);
  const buy = intent.action === "buy";
  const outcome = outcomeLabels[intent.outcome]();

  useEffect(() => {
    receipt.current?.scrollIntoView({
      block: "nearest",
      behavior: scrolling(),
    });
  }, []);

  return (
    <div ref={receipt} className="h-full max-nav:scroll-mb-44">
      <Moment
        visual={
          <Orbit
            size="medium"
            isMoving={!settled}
            tone={outcomeTones[intent.outcome]}
          >
            <OutcomeMark outcome={intent.outcome} />
          </Orbit>
        }
        details={
          <>
            <Detail label={m.status()}>
              <span role="status" className="flex grow justify-end">
                <Status {...trade} />
              </span>
            </Detail>
            <Detail label={m.your_pick()}>{outcome}</Detail>
            {buy ? (
              <Detail
                key={settled ? "paid" : "cost"}
                label={settled ? m.paid() : m.cost()}
              >
                {dollars(intent.amount, "up")}
              </Detail>
            ) : (
              <Detail label={m.if_wins_too({ outcome })}>
                <span data-testid="remaining" className="grow">
                  <SkeletonText filler="00.00">
                    {remaining === undefined ? undefined : dollars(remaining)}
                  </SkeletonText>
                </span>
              </Detail>
            )}
            <Detail label={m.transaction()}>
              <SkeletonText filler={m.view_transaction()}>
                {settled && (
                  <a
                    className="flex items-center gap-1 underline"
                    href={EXPLORER + settled.hash}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {m.view_transaction()}
                    <ArrowUpRight size={16} />
                  </a>
                )}
              </SkeletonText>
            </Detail>
          </>
        }
      >
        <div className="grid w-full justify-items-center gap-1">
          <p className="w-full text-amount" data-testid="received">
            {dollars(settled?.output ?? intent.minOut)}
          </p>
          <p
            key={settled ? "settled" : "pending"}
            className="w-full text-button"
          >
            {buy
              ? m.if_wins({ outcome })
              : settled
                ? m.cash_added()
                : m.net_sale()}
          </p>
        </div>
      </Moment>
    </div>
  );
}
