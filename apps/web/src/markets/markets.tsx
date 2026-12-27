import { Button } from "@delfos/ui/components/button";
import { Input } from "@delfos/ui/components/fields";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";
import { Segments } from "@delfos/ui/components/segments";
import { Link } from "@tanstack/react-router";
import { ArrowDownRight, ArrowUpRight, History } from "lucide-react";
import { useState } from "react";

import { EmptyState, PageSection } from "../components/layout";
import {
  Chance,
  MarketCard,
  OutcomeButtons,
  RoundBanner,
} from "../components/market";
import { MarketGrid, MarketToolbar } from "../components/market-browser";
import { useMarketSearch } from "../components/market-search";
import { m } from "../paraglide/messages.js";
import { usePreferences } from "../preferences";
import { useProduct } from "../product";
import { countdown, Dial } from "../trading/round-wait";
import { dollarPrice, moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { Probability } from "./probability";

const PAGE = 6;

const outcomes = { yes: "Yes", no: "No" } as const;

function RoundCard({ list }: { list: boolean }) {
  const { live, chart, trade } = useProduct();
  const { round, now, isClosed, next } = live;
  const open = round?.market && !isClosed ? round : null;
  const latest = open && chart.chart?.points.at(-1);

  const opening =
    next &&
    ("error" in next
      ? m.index_error()
      : next.isOpening
        ? m.round_opening()
        : m.opens_in({ time: countdown(next.start - now) }));

  return (
    <MarketCard
      list={list}
      symbol="bitcoin"
      question={m.btc_question()}
      title={<Link to="/" />}
      chance={latest && <Chance value={latest.probabilityBps / 100} />}
      ends={
        <SkeletonText filler={m.opens_in({ time: "00:00" })}>
          {open ? m.closes_in({ time: countdown(open.end - now) }) : opening}
        </SkeletonText>
      }
      aside={
        <span className="text-caption text-secondary">{m.five_minutes()}</span>
      }
    >
      {open ? (
        <OutcomeButtons
          question={m.btc_question()}
          yes={m.yes()}
          no={m.no()}
          onChoose={(outcome) => trade("buy", outcomes[outcome])}
        />
      ) : opening ? (
        <Button
          size="block"
          tone="neutral"
          className="col-span-2"
          render={<Link to="/" />}
        >
          {m.open_live()}
        </Button>
      ) : (
        <SkeletonBlock className="col-span-2 h-11 rounded-full" />
      )}
    </MarketCard>
  );
}

function OpenMarkets() {
  const { live, choose, trade } = useProduct();
  const { layout, setLayout } = usePreferences();
  const { data, error } = useIndex(indexes.football, "football");
  const [limit, setLimit] = useState(PAGE);

  const {
    category,
    setCategory,
    query,
    setQuery,
    isSearching,
    toggleSearch,
    reset,
  } = useMarketSearch();

  const list = layout === "list";
  const term = query.trim().toLowerCase();
  const finds = (question: string) => question.toLowerCase().includes(term);
  const shows = (group: string) => category === "all" || category === group;
  const showsRound = shows("prices") && finds(m.btc_question());
  const showsMatches = shows("football");

  const matches = data?.matches.filter(
    ({ fixture, final, cutoff }) =>
      !final && live.now < cutoff && finds(m.home_win(fixture)),
  );

  return (
    <PageSection
      title={m.markets()}
      toolbar={
        <MarketToolbar
          search={isSearching}
          toggleSearch={toggleSearch}
          layout={layout}
          setLayout={setLayout}
          filters={
            <Segments
              variant="filters"
              label={m.category()}
              value={category}
              onChange={setCategory}
              options={[
                { value: "all", label: m.all() },
                { value: "prices", label: m.prices() },
                { value: "football", label: m.football() },
              ]}
            />
          }
        >
          <Button
            size="small"
            tone="ghost"
            render={<Link to="/results" />}
            className="max-nav:w-11"
            aria-label={m.results()}
          >
            <History size={20} />
            <span className="max-nav:hidden">{m.results()}</span>
          </Button>
        </MarketToolbar>
      }
    >
      {isSearching && (
        <Input
          type="search"
          autoFocus
          aria-label={m.search()}
          placeholder={m.search()}
          value={query}
          onValueChange={setQuery}
        />
      )}
      <MarketGrid list={list}>
        {showsRound && <RoundCard list={list} />}
        {showsMatches &&
          (matches
            ? matches.slice(0, limit).map((match) => {
                const question = m.home_win(match.fixture);

                return (
                  <MarketCard
                    key={match.market}
                    list={list}
                    symbol="football"
                    question={question}
                    title={
                      <Link
                        to="/markets/$match"
                        params={{ match: match.market }}
                        state={{ action: "buy" }}
                        onClick={() => choose("buy", "Yes")}
                      />
                    }
                    chance={
                      match.probabilityBps !== null && (
                        <Chance value={match.probabilityBps / 100} />
                      )
                    }
                    ends={moment(match.cutoff)}
                    aside={
                      <span className="text-caption text-secondary">
                        Premier League
                      </span>
                    }
                  >
                    <OutcomeButtons
                      question={question}
                      yes={m.yes()}
                      no={m.no()}
                      onChoose={(outcome) =>
                        trade("buy", outcomes[outcome], match.market)
                      }
                    />
                  </MarketCard>
                );
              })
            : !error && (
                <SkeletonBlock
                  className={list ? "h-24" : "h-44 rounded-lg mobile:h-52"}
                />
              ))}
      </MarketGrid>
      {showsMatches && error && <p role="status">{m.index_error()}</p>}
      {showsMatches && matches && matches.length > limit && (
        <Button
          tone="ghost"
          className="justify-self-center"
          onClick={() => setLimit(limit + PAGE)}
        >
          {m.show_more()}
        </Button>
      )}
      {!showsRound &&
        !error &&
        (!showsMatches || matches?.length === 0) &&
        (term ? (
          <EmptyState message={m.empty()}>
            <Button tone="outline" onClick={reset}>
              {m.reset()}
            </Button>
          </EmptyState>
        ) : (
          <EmptyState message={m.no_open_markets()}>
            <Button tone="outline" render={<Link to="/results" />}>
              {m.results()}
            </Button>
          </EmptyState>
        ))}
    </PageSection>
  );
}

export function Markets() {
  const { live, chart, trade } = useProduct();
  const { round, now, isClosed, next, hasLeft } = live;
  const open = round?.market && !isClosed ? round : null;
  const waiting = !open && Boolean(next || isClosed);

  return (
    <>
      <RoundBanner
        question={m.btc_question()}
        remaining={
          <span
            className={`block h-7 w-16 rounded-md bg-hero-surface py-1 text-center text-button tabular-nums ${waiting ? "invisible" : ""}`}
          >
            <SkeletonText tone="hero" filler="00:00">
              {open ? countdown(open.end - now) : undefined}
            </SkeletonText>
          </span>
        }
        chart={
          <div className="grid h-42 content-center gap-3">
            {!waiting ? (
              <>
                <div className="flex h-9 items-center justify-between gap-3 tabular-nums">
                  <span className="text-caption">{m.starting_price()}</span>
                  <strong className="grow text-right text-subtitle compact:text-headline">
                    <SkeletonText tone="hero" filler="$00,000.00">
                      {open ? dollarPrice(open.opening) : undefined}
                    </SkeletonText>
                  </strong>
                </div>
                <Probability snapshot={chart} now={now} />
              </>
            ) : next && (!isClosed || hasLeft) ? (
              <div key="dial" className="justify-self-center">
                <Dial next={next} now={now} size="medium" tone="hero" />
              </div>
            ) : (
              <p>{m.closed_round()}</p>
            )}
          </div>
        }
        actions={
          !open && !waiting ? (
            <SkeletonBlock
              tone="hero"
              className="col-span-2 h-12 rounded-md mobile:h-14"
            />
          ) : open ? (
            <>
              <Button
                size="choice"
                className="focus-visible:outline-on-hero"
                tone="orange"
                onClick={() => trade("buy", "Yes")}
              >
                <ArrowUpRight size={20} className="max-compact:hidden" />
                {m.buy_outcome({ outcome: m.yes() })}
              </Button>
              <Button
                size="choice"
                className="focus-visible:outline-on-hero"
                tone="lavender"
                onClick={() => trade("buy", "No")}
              >
                <ArrowDownRight size={20} className="max-compact:hidden" />
                {m.buy_outcome({ outcome: m.no() })}
              </Button>
            </>
          ) : (
            <Button
              className="col-span-2 focus-visible:outline-on-hero"
              size="choice"
              tone="lavender"
              render={<Link to="/" />}
            >
              {isClosed && !hasLeft ? m.see_result() : m.open_live()}
            </Button>
          )
        }
      />
      <OpenMarkets />
    </>
  );
}
