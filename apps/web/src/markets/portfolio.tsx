import type { History, Portfolio as Holdings } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { Columns, Stack } from "@delfos/ui/components/layout";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";
import { Detail } from "@delfos/ui/components/stage";
import { Card } from "@delfos/ui/components/surface";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { useNavigation } from "../components/navigation";
import { Activity } from "../components/activity";
import { PageSection } from "../components/layout";
import { symbols } from "../components/market";
import { m } from "../paraglide/messages.js";
import { dollars, outcomeLabels } from "../trading/amounts";
import type { AccountView } from "../trading/offer";
import { resultLabels } from "../trading/round-result";
import { moment, timestamp } from "./format";
import { indexes, useIndex } from "./indexed";
import { RoundDetails } from "./round-details";

type Entry = (typeof History.Type.entries)[number];

type Position = (typeof Holdings.Type.positions)[number];

type Owner = { owner: AccountView["account"]; now: bigint; through: number };

type Exit = (outcome: "Yes" | "No", match?: string) => void;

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

function Timeline({ owner, through, now }: Owner) {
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
        data.entries.slice(0, limit).map((entry) => (
          <RoundDetails
            key={entry.id}
            football={Boolean(entry.fixture)}
            market={entry.market}
            now={now}
            transaction={entry.transaction}
            trigger={
              <Button size="row" tone="plain">
                <Activity
                  {...activity(entry)}
                  icon={
                    <img
                      src={entry.fixture ? symbols.football : symbols.bitcoin}
                      alt=""
                      width="36"
                      height="36"
                    />
                  }
                  subtitle={
                    entry.fixture
                      ? m.match_name(entry.fixture)
                      : timestamp(Date.parse(entry.closedAt))
                  }
                />
                <ChevronRight size={18} className="shrink-0 text-secondary" />
              </Button>
            }
          />
        ))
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

function Holding({
  position,
  now,
  view,
  onSell,
}: {
  position: Position;
  now: bigint;
  view: AccountView | undefined;
  onSell: Exit;
}) {
  const { match } = useNavigation();
  const { market, cutoff, final, cashOut, payout } = position;
  const outcomes = ["Yes", "No"] as const;

  return (
    <section className="grid gap-2 text-caption tabular-nums">
      <RoundDetails
        market={market}
        football={Boolean(position.fixture)}
        now={now}
        trigger={
          <Button tone="plain" size="row">
            <img
              src={position.fixture ? symbols.football : symbols.bitcoin}
              width="32"
              height="32"
              alt={position.fixture ? "" : "Bitcoin"}
            />
            <span className="mr-auto text-button">
              {position.fixture
                ? m.home_win(position.fixture)
                : moment(position.start)}
            </span>
            <ChevronRight size={18} className="shrink-0 text-secondary" />
          </Button>
        }
      />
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
                : Boolean(position.fixture || match));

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
                        onSell(outcome, position.fixture ? market : undefined)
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

export function Portfolio({
  account,
  view,
  now,
  through,
  onLive,
  onSell,
  isPending,
  unread,
}: {
  account: AccountView["account"] | null | undefined;
  view: AccountView | undefined;
  now: bigint;
  through: number;
  onLive: () => void;
  onSell: Exit;
  isPending: boolean;
  unread: string | undefined;
}) {
  const owner = account && !isPending ? account : null;
  const guest = account === null;
  const [limit, setLimit] = useState(3);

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
            {unread && <p role="status">{unread}</p>}
            {account === undefined ? (
              <SkeletonBlock className="h-12 rounded-full" />
            ) : (
              <Button tone="orange" onClick={onLive}>
                {isPending || view?.unsettled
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
                      <Holding
                        key={position.market}
                        position={position}
                        now={now}
                        view={view}
                        onSell={onSell}
                      />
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
            <Timeline key={owner} owner={owner} through={through} now={now} />
          </div>
        )}
      </Columns>
    </PageSection>
  );
}
