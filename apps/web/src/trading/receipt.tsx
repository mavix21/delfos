import { Badge } from "@delfos/ui/components/surface";
import { ArrowUpRight, Check } from "lucide-react";
import type { TradeIntent } from "@delfos/account/trade";
import { type ReactNode, useEffect, useRef } from "react";

import bitcoin from "../assets/bitcoin.svg";
import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels } from "./amounts";
import type { Settled } from "./settlement";

const UNKNOWN = "–";

const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";

export type ReceiptTrade = {
  account: TradeIntent["market"];
  intent: TradeIntent;
  isMatched: boolean;
  settled?: Settled;
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2">
      <dt className="text-secondary">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Receipt({
  trade: { intent, isMatched, settled },
  remaining,
}: {
  trade: ReceiptTrade;
  remaining: bigint | undefined;
}) {
  const receipt = useRef<HTMLDivElement>(null);
  const buy = intent.action === "buy";
  const outcome = outcomeLabels[intent.outcome]();

  useEffect(() => {
    receipt.current?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <div
      ref={receipt}
      className="col-start-1 row-start-1 grid content-start gap-6 pt-6 text-body tabular-nums nav:content-center nav:pt-0"
    >
      <div className="grid justify-items-center gap-2 text-center">
        <img src={bitcoin} width="36" height="36" alt="" />
        <p className="text-caption text-secondary">{m.btc_question()}</p>
        <p className="text-amount" data-testid="received">
          {dollars(settled?.output ?? intent.minOut)}
        </p>
        <p className="text-button">
          {buy
            ? m.if_wins({ outcome })
            : settled
              ? m.cash_added()
              : m.net_sale()}
        </p>
      </div>
      <dl className="grid gap-3 border-t border-dashed border-hairline pt-6">
        <Row label={m.status()}>
          <span role="status">
            <Badge tone={settled ? "gain" : "warm"}>
              {settled && <Check size={16} className="mr-1" />}
              {settled ? m.settled() : isMatched ? m.settling() : m.sending()}
            </Badge>
          </span>
        </Row>
        <Row label={m.your_pick()}>{outcome}</Row>
        {buy ? (
          <Row label={settled ? m.paid() : m.cost()}>
            {dollars(intent.amount, "up")}
          </Row>
        ) : (
          <Row label={m.if_wins_too({ outcome })}>
            <span data-testid="remaining">
              {remaining === undefined ? UNKNOWN : dollars(remaining)}
            </span>
          </Row>
        )}
        <Row label={m.transaction()}>
          {settled ? (
            <a
              className="flex items-center gap-1 underline"
              href={EXPLORER + settled.hash}
              target="_blank"
              rel="noreferrer"
            >
              {m.view_transaction()}
              <ArrowUpRight size={16} />
            </a>
          ) : (
            UNKNOWN
          )}
        </Row>
      </dl>
    </div>
  );
}
