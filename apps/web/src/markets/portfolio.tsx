import type { History, Portfolio as Holdings } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { Columns, Stack } from "@delfos/ui/components/layout";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";
import { Detail } from "@delfos/ui/components/stage";
import { Card } from "@delfos/ui/components/surface";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { useState } from "react";

import { CashActions } from "../cash/cash-actions";
import { Activity } from "../components/activity";
import { PageSection } from "../components/layout";
import { symbols } from "../components/market";
import { m } from "../paraglide/messages.js";
import { useProduct } from "../product";
import { dollars, outcomeLabels } from "../trading/amounts";
import { failures } from "../trading/failures";
import type { AccountView } from "../trading/offer";
import { resultLabels } from "../trading/round-result";
import { transactionUrl } from "../trading/explorer";
import { moment, timestamp } from "./format";
import { indexes, useIndex } from "./indexed";
import { MarketLink } from "./market-link";

type Entry = (typeof History.Type.entries)[number];

type Position = (typeof Holdings.Type.positions)[number];

type Owner = { owner: AccountView["account"]; through: number };

function activity(entry: Entry) {
  switch (entry.kind) {
    case "bought":
      return {
        title: m.bought({ outcome: outcomeLabels[entry.details.outcome]() }),
        amount: "−" + dollars(entry.details.usdc_in, "up"),
      };
    case "sold":
      return {
        title: m.sold({ outcome: outcomeLabels[entry.details.outcome]() }),
        amount: "+" + dollars(entry.details.usdc_out),
      };
    case "redeemed":
      return { title: m.paid_out(), amount: dollars(entry.details.paid) };
    case "split":
      return {
        title: m.split(),
        amount: "−" + dollars(entry.details.amount, "up"),
      };
    case "merge":
      return { title: m.merge(), amount: "+" + dollars(entry.details.amount) };
  }
}

function Event({ entry }: { entry: Entry }) {
  const { market, fixture, transaction } = entry;
  const { title, amount } = activity(entry);

  return (
    <div className="flex items-center gap-2">
      <Button
        size="row"
        tone="plain"
        render={<MarketLink market={market} isMatch={Boolean(fixture)} />}
      >
        <Activity
          title={title}
          amount={amount}
          icon={
            <img
              src={fixture ? symbols.football : symbols.bitcoin}
              alt=""
              width="36"
              height="36"
            />
          }
          subtitle={
            fixture
              ? m.match_name(fixture)
              : timestamp(Date.parse(entry.closedAt))
          }
        />
      </Button>
      <Button
        size="icon"
        tone="ghost"
        aria-label={m.view_transaction_of({ title })}
        render={
          <a
            href={transactionUrl(transaction)}
            target="_blank"
            rel="noreferrer"
          />
        }
      >
        <ArrowUpRight size={18} />
      </Button>
    </div>
  );
}

function Timeline({ owner, through }: Owner) {
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const [limit, setLimit] = useState(5);
  const path = "history/" + owner + (cursor ? "?before=" + cursor : "");
  const { data, error } = useIndex(indexes.history, path, through);
  const before = data?.before;

  if (data && !cursor && !data.entries.length) return null;

  return (
    <Card title={m.activity()}>
      {error ? (
        <p>{m.index_error()}</p>
      ) : !data ? (
        <SkeletonBlock className="h-16 rounded-md" />
      ) : (
        data.entries
          .slice(0, limit)
          .map((entry) => <Event key={entry.id} entry={entry} />)
      )}
      {data && data.entries.length > limit && (
        <Button tone="ghost" onClick={() => setLimit(limit + 5)}>
          {m.show_more()}
        </Button>
      )}
      {cursor && (
        <Button
          tone="neutral"
          onClick={() => {
            setPages(pages.slice(0, -1));
            setLimit(5);
          }}
        >
          {m.newer()}
        </Button>
      )}
      {before && data.entries.length <= limit && (
        <Button
          tone="neutral"
          onClick={() => {
            setPages([...pages, before]);
            setLimit(5);
          }}
        >
          {m.older()}
        </Button>
      )}
    </Card>
  );
}

function Holding({ position }: { position: Position }) {
  const { live, view, trade } = useProduct();
  const { now } = live;
  const { market, fixture, cutoff, final, cashOut, payout } = position;
  const outcomes = ["Yes", "No"] as const;

  return (
    <section className="grid gap-2 text-caption tabular-nums">
      <Button
        tone="plain"
        size="row"
        render={<MarketLink market={market} isMatch={Boolean(fixture)} />}
      >
        <img
          src={fixture ? symbols.football : symbols.bitcoin}
          width="32"
          height="32"
          alt={fixture ? "" : "Bitcoin"}
        />
        <span className="mr-auto text-button">
          {fixture ? m.home_win(fixture) : moment(position.start)}
        </span>
        <ChevronRight size={18} className="shrink-0 text-secondary" />
      </Button>
      {final && payout !== null ? (
        <dl>
          <Detail label={m.result()}>{resultLabels[final.result]()}</Detail>
          <Detail label={m.paid_out()}>{dollars(payout)}</Detail>
        </dl>
      ) : (
        <>
          {now >= cutoff && <p>{m.pending_result()}</p>}
          {outcomes.map((outcome) => {
            const amount = outcome === "Yes" ? position.yes : position.no;

            if (!amount) return null;
            const quote = cashOut?.[outcome];

            const canSell =
              view &&
              !view.unsettled &&
              (view.market === market
                ? view.balances[outcome] === amount
                : Boolean(fixture));

            return (
              <div key={outcome} className="grid gap-2">
                <dl>
                  <Detail
                    label={m.if_wins({ outcome: outcomeLabels[outcome]() })}
                  >
                    {dollars(amount)}
                  </Detail>
                </dl>
                {now < cutoff &&
                  (canSell ? (
                    <Button
                      size="block"
                      tone="neutral"
                      onClick={() =>
                        trade("sell", outcome, fixture ? market : undefined)
                      }
                    >
                      {view.market === market &&
                      quote &&
                      quote.amount === amount &&
                      now < quote.expiresAt
                        ? m.sell_for({ amount: dollars(quote.usdcOut) })
                        : m.sell_position()}
                    </Button>
                  ) : (
                    <SkeletonBlock
                      isStill={Boolean(view?.unsettled)}
                      className="h-11 rounded-full"
                    />
                  ))}
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}

export function Portfolio() {
  const { account, view, through, isPending, unread, refresh, openPending } =
    useProduct();

  const isBusy = isPending || Boolean(view?.unsettled);
  const owner = account && !isPending ? account : null;
  const guest = account === null;
  const [limit, setLimit] = useState(3);

  async function start() {
    await openPending();

    if (guest) document.getElementById("account")?.focus();
  }

  const { data, error } = useIndex(
    indexes.portfolio,
    owner && "portfolio/" + owner,
    through,
  );

  return (
    <PageSection title={m.portfolio()}>
      <Columns>
        <Stack spacious>
          <Card title={m.cash()}>
            {guest ? (
              <p className="flex min-h-12 items-center">
                {m.test_disclaimer()}
              </p>
            ) : (
              <p className="text-amount tabular-nums">
                <SkeletonText filler="00.00" label={m.reading_cash()}>
                  {owner && view ? dollars(view.balances.cash) : undefined}
                </SkeletonText>
              </p>
            )}
            {unread && <p role="status">{failures[unread]()}</p>}
            {!guest && (
              <CashActions
                account={account ?? null}
                cash={owner && view ? view.balances.cash : undefined}
                onMoved={refresh}
              />
            )}
            {account === undefined ? (
              <SkeletonBlock className="h-12 rounded-full" />
            ) : (
              <Button
                tone={guest ? "orange" : "ghost"}
                onClick={() => void start()}
              >
                {isBusy
                  ? m.view_trade()
                  : guest
                    ? m.get_started()
                    : m.open_live()}
              </Button>
            )}
          </Card>
          {!guest && !isPending && data?.positions.length !== 0 && (
            <Card title={m.positions()}>
              <div className="grid min-h-40 content-start gap-4">
                {error ? (
                  <p>{m.index_error()}</p>
                ) : !data ? (
                  <SkeletonBlock className="h-36 rounded-md" />
                ) : (
                  data.positions
                    .slice(0, limit)
                    .map((position) => (
                      <Holding key={position.market} position={position} />
                    ))
                )}
              </div>
              {data && data.positions.length > limit && (
                <Button tone="ghost" onClick={() => setLimit(limit + 3)}>
                  {m.show_more()}
                </Button>
              )}
            </Card>
          )}
        </Stack>
        {owner && (
          <div className={data || error ? "" : "max-nav:invisible"}>
            <Timeline key={owner} owner={owner} through={through} />
          </div>
        )}
      </Columns>
    </PageSection>
  );
}
