import { useNavigation } from "../components/navigation";
import type { Rounds } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { Input } from "@delfos/ui/components/fields";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";
import { Segments } from "@delfos/ui/components/segments";
import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Minus,
} from "lucide-react";

import { EmptyState, PageSection } from "../components/layout";
import { RoundBanner } from "../components/market";
import { MarketGrid, MarketToolbar } from "../components/market-browser";
import { m } from "../paraglide/messages.js";
import { resultLabels } from "../trading/round-result";
import { countdown, Dial } from "../trading/round-wait";
import { seconds, type useRound } from "../trading/use-round";
import { Football } from "./football";
import { dollarPrice, moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { Probability, type useChart } from "./probability";
import { RoundDetails } from "./round-details";

type Round = (typeof Rounds.Type.rounds)[number];

const marks = { Yes: ArrowUpRight, No: ArrowDownRight, Void: Minus };

const tones = {
  Yes: "bg-market-up text-on-color",
  No: "bg-market-down text-on-color",
  Void: "bg-elevated text-secondary",
};

function PastRound({
  round,
  now,
  list,
}: {
  round: Round;
  now: bigint;
  list: boolean;
}) {
  const { market, final, start } = round;

  const Mark = final ? marks[final.result] : null;

  return (
    <article className={list ? "" : "rounded-lg bg-surface"}>
      <RoundDetails
        market={market}
        now={now}
        trigger={
          <Button
            size="row"
            tone="plain"
            className={
              list ? "min-h-15 py-3" : "min-h-17 p-4 mobile:min-h-19 mobile:p-5"
            }
          >
            {!final || !Mark ? (
              <SkeletonBlock className="size-9 shrink-0 rounded-full" />
            ) : (
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-full ${tones[final.result]}`}
              >
                <Mark size={20} />
              </span>
            )}
            <span className="flex grow flex-wrap items-center justify-between gap-x-3 gap-y-1 text-button">
              <span>{moment(start)}</span>
              <span key={final?.result} className="text-caption text-secondary">
                {final ? resultLabels[final.result]() : m.pending_result()}
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-secondary" />
          </Button>
        }
      />
    </article>
  );
}

function Recent({
  now,
  onOpen,
}: {
  now: bigint;
  onOpen: (market: string) => void;
}) {
  const [openedAt, setOpenedAt] = useState(seconds);
  const { data, error } = useIndex(indexes.rounds, "rounds");
  const football = useIndex(indexes.football, "football");

  const {
    layout,
    setLayout,
    query,
    setQuery,
    search,
    toggleSearch,
    reset,
    result: filter,
    setResult: setFilter,
  } = useNavigation();

  const list = layout === "list";
  const [expanded, setExpanded] = useState(false);
  const limit = 6;

  const hasNewRounds = data?.rounds.some((round) => round.cutoff > openedAt);

  const searchTerm = query.trim().toLowerCase();

  const matches = football.data?.matches.filter(
    ({ fixture, final }) =>
      (filter === "all" || final?.result === filter) &&
      m.home_win(fixture).toLowerCase().includes(searchTerm),
  );

  const rounds = data?.rounds.filter(
    ({ final, start, cutoff }) =>
      cutoff <= openedAt &&
      (filter === "all" || final?.result === filter) &&
      ("BTC " + m.btc_question() + " " + moment(start))
        .toLowerCase()
        .includes(searchTerm),
  );

  const recent = (
    <PageSection
      title={m.previous_rounds()}
      toolbar={
        <MarketToolbar
          search={search}
          toggleSearch={toggleSearch}
          layout={layout}
          setLayout={setLayout}
          filters={
            <Segments
              variant="filters"
              label={m.result()}
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: m.all() },
                { value: "Yes", label: m.yes() },
                { value: "No", label: m.no() },
                { value: "Void", label: m.canceled() },
              ]}
            />
          }
        />
      }
    >
      {search && (
        <Input
          type="search"
          autoFocus
          aria-label={m.search()}
          placeholder={m.search()}
          value={query}
          onValueChange={setQuery}
        />
      )}
      {error ? (
        <p role="status">{m.index_error()}</p>
      ) : (
        <MarketGrid list={list}>
          {rounds
            ? rounds
                .slice(0, expanded ? rounds.length : limit)
                .map((round) => (
                  <PastRound
                    key={round.market}
                    round={round}
                    list={list}
                    now={now}
                  />
                ))
            : ["a", "b", "c", "d", "e", "f"].map((key) => (
                <SkeletonBlock
                  key={key}
                  className={list ? "h-15" : "h-17 rounded-lg mobile:h-19"}
                />
              ))}
        </MarketGrid>
      )}
      {rounds && rounds.length > limit && !expanded && (
        <Button
          className="justify-self-center"
          tone="ghost"
          onClick={() => setExpanded(true)}
        >
          {m.show_more()}
        </Button>
      )}
      {hasNewRounds && (
        <Button
          tone="outline"
          className="justify-self-center"
          onClick={() => setOpenedAt(seconds())}
        >
          {m.new_rounds()}
        </Button>
      )}
      {rounds?.length === 0 &&
        !hasNewRounds &&
        (matches?.length === 0 || football.error) &&
        (data?.rounds.length || football.data?.matches.length ? (
          <EmptyState message={m.empty()}>
            <Button tone="outline" onClick={reset}>
              {m.reset()}
            </Button>
          </EmptyState>
        ) : (
          <p>{m.no_rounds()}</p>
        ))}
    </PageSection>
  );

  return (
    <>
      {recent}
      {matches && matches.length > 0 && (
        <Football now={now} list={list} matches={matches} onOpen={onOpen} />
      )}
    </>
  );
}

export function Markets({
  live,
  chart,
  onLive,
  onBuy,
  onOpen,
}: {
  chart: ReturnType<typeof useChart>;
  live: ReturnType<typeof useRound>;
  onLive: () => void;
  onOpen: (market: string) => void;
  onBuy: (outcome: "Yes" | "No") => void;
}) {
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
                onClick={() => onBuy("Yes")}
              >
                <ArrowUpRight size={20} className="max-compact:hidden" />
                {m.buy_outcome({ outcome: m.yes() })}
              </Button>
              <Button
                size="choice"
                className="focus-visible:outline-on-hero"
                tone="lavender"
                onClick={() => onBuy("No")}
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
              onClick={onLive}
            >
              {isClosed && !hasLeft ? m.see_result() : m.open_live()}
            </Button>
          )
        }
      />
      <Recent now={now} onOpen={onOpen} />
    </>
  );
}
