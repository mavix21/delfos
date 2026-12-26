import type { Fixing } from "@delfos/indexer/responses";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { Sheet } from "@delfos/ui/components/overlays";

import type { ReactElement } from "react";

import { m } from "../paraglide/messages.js";
import { transactionUrl } from "../trading/explorer";
import { resultLabels } from "../trading/round-result";
import { MatchHistory } from "./football";
import { dollarPrice, moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { Probability, useChart, type MarketId } from "./probability";

const verdicts = {
  Agreeing: m.agrees,
  Divergent: m.diverged,
  Future: m.excluded,
  Stale: m.excluded,
  Late: m.excluded,
  Invalid: m.excluded,
};

type Prices = typeof Fixing.Type;

function Comparison({
  fixing,
  source,
}: {
  fixing: Prices;
  source: "redstone" | "chainlink";
}) {
  const reading = fixing[source];

  if (reading[0] === "Unavailable") return <td>{m.unavailable()}</td>;
  const [, [verdict], value] = reading;

  return (
    <td className="py-1 align-top">
      {"price" in value
        ? dollarPrice(value.price, Number(value.decimals))
        : dollarPrice(value.answer, 18)}
      <span className="block text-small text-secondary">
        {verdicts[verdict]()}
      </span>
    </td>
  );
}

function Prices({
  opening,
  closing,
}: {
  opening: Prices;
  closing: Prices | null;
}) {
  return (
    <table className="w-full text-right text-caption tabular-nums">
      <thead className="text-secondary">
        <tr>
          <td />
          <th scope="col">{m.starting_price()}</th>
          {closing && <th scope="col">{m.price_end()}</th>}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="py-2 text-left">
            Reflector
          </th>
          <td>{dollarPrice(opening.primary.price)}</td>
          {closing && <td>{dollarPrice(closing.primary.price)}</td>}
        </tr>
        <tr>
          <th scope="row" className="text-left">
            RedStone
          </th>
          <Comparison fixing={opening} source="redstone" />
          {closing && <Comparison fixing={closing} source="redstone" />}
        </tr>
        <tr>
          <th scope="row" className="text-left">
            Chainlink
          </th>
          <Comparison fixing={opening} source="chainlink" />
          {closing && <Comparison fixing={closing} source="chainlink" />}
        </tr>
      </tbody>
    </table>
  );
}

function Transaction({ hash, label }: { hash: string; label: string }) {
  return (
    <a
      className="inline-flex min-h-11 items-center underline"
      target="_blank"
      rel="noreferrer"
      href={transactionUrl(hash)}
    >
      {label}
    </a>
  );
}

function Evidence({
  market,
  now,
  transaction,
}: {
  market: MarketId;
  now: bigint;
  transaction: string | undefined;
}) {
  const receipt = useIndex(indexes.receipt, "receipt/" + market);
  const snapshot = useChart(market);
  const { data } = receipt;
  const error = receipt.error ?? snapshot.error;

  if (!data || data.market !== market || (!snapshot.chart && !snapshot.error))
    return (
      <div className="grid min-h-112 content-start gap-3">
        {error ? (
          <p>{error === "missing" ? m.no_data() : m.index_error()}</p>
        ) : (
          <>
            <SkeletonBlock className="h-6 rounded-md" />
            <SkeletonBlock className="h-32 rounded-md" />
            <SkeletonBlock className="h-36 rounded-md" />
            <SkeletonBlock className="h-11 rounded-md" />
          </>
        )}
      </div>
    );

  const { final, opening, closing, cutoff } = data;

  return (
    <div className="grid min-h-112 content-start gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-button">
        {moment(data.start)}
        <strong key={final?.result ?? (now >= cutoff ? "closed" : "open")}>
          {final
            ? resultLabels[final.result]()
            : now >= cutoff
              ? m.pending_result()
              : m.live()}
        </strong>
      </div>
      <div className="rounded-md bg-hero-surface p-4 text-on-hero">
        <Probability snapshot={snapshot} now={now} />
      </div>
      {final?.result === "Void" && (
        <p className="text-caption">
          {final.reason === "MissingClose" ? m.missing_close() : m.divergence()}{" "}
          {m.void_payout()}
        </p>
      )}
      <Prices opening={opening} closing={closing} />
      <div className="flex flex-wrap gap-x-4 text-caption">
        {transaction && (
          <Transaction hash={transaction} label={m.transaction()} />
        )}
        <Transaction hash={data.listedBy} label={m.listing()} />
        {final && <Transaction hash={final.transaction} label={m.result()} />}
      </div>
    </div>
  );
}

export function RoundDetails({
  football = false,
  market,
  now,
  trigger,
  transaction,
}: {
  football?: boolean;
  transaction?: string;
  market: MarketId;
  now: bigint;
  trigger: ReactElement;
}) {
  return (
    <Sheet
      trigger={trigger}
      title={football ? m.match_details() : m.round_details()}
      closeLabel={m.close()}
    >
      {football ? (
        <MatchHistory market={market} transaction={transaction} />
      ) : (
        <Evidence transaction={transaction} market={market} now={now} />
      )}
    </Sheet>
  );
}
