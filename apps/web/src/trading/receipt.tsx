import { Badge } from "@delfos/ui/components/surface";
import { ArrowUpRight, Check } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

import bitcoin from "../assets/bitcoin.svg";
import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels } from "./amounts";
import type { PlacedTrade } from "./offer";

const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";

export type ReceiptTrade = PlacedTrade & { remaining: bigint };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2">
      <dt className="text-secondary">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Receipt({
  trade: { intent, hash, ledger, remaining },
}: {
  trade: ReceiptTrade;
}) {
  const receipt = useRef<HTMLDivElement>(null);
  const buy = intent.action === "buy";
  const outcome = outcomeLabels[intent.outcome]();
  const isSettled = ledger !== undefined;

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
        <p className="text-amount">{dollars(intent.minOut)}</p>
        <p className="text-button">
          {buy
            ? m.if_wins({ outcome })
            : isSettled
              ? m.cash_added()
              : m.net_sale()}
        </p>
      </div>
      <dl className="grid gap-3 border-t border-dashed border-hairline pt-6">
        <Row label={m.status()}>
          <span role="status">
            <Badge tone={isSettled ? "gain" : "warm"}>
              {isSettled && <Check size={16} className="mr-1" />}
              {isSettled ? m.settled() : hash ? m.settling() : m.sending()}
            </Badge>
          </span>
        </Row>
        <Row label={m.your_pick()}>{outcome}</Row>
        {buy ? (
          <Row label={m.paid()}>{dollars(intent.amount)}</Row>
        ) : (
          <Row label={m.if_wins_too({ outcome })}>{dollars(remaining)}</Row>
        )}
        <Row label={m.transaction()}>
          {isSettled ? (
            <a
              className="flex items-center gap-1 underline"
              href={EXPLORER + hash}
              target="_blank"
              rel="noreferrer"
            >
              {m.view_transaction()}
              <ArrowUpRight size={16} />
            </a>
          ) : (
            "–"
          )}
        </Row>
      </dl>
    </div>
  );
}
