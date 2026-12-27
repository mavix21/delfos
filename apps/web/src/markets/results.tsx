import type { Football, Rounds } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { Segments } from "@delfos/ui/components/segments";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Minus,
} from "lucide-react";
import { Schema } from "effect";
import { useState } from "react";

import { EmptyState, PageSection } from "../components/layout";
import { MarketGrid } from "../components/market-browser";
import { m } from "../paraglide/messages.js";
import { useProduct } from "../product";
import { resultLabels } from "../trading/round-result";
import { seconds } from "../trading/use-round";
import { moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { MarketLink } from "./market-link";

type Ended =
  | (typeof Rounds.Type.rounds)[number]
  | (typeof Football.Type.matches)[number];

type ResultFilter = keyof typeof resultLabels;

export type ResultSearch = { result?: ResultFilter | undefined };

const isResult = Schema.is(Schema.Literals(["Yes", "No", "Void"]));

export const resultFilter = <T,>(value: T) =>
  isResult(value) ? value : undefined;

const PAGE = 12;

const marks = { Yes: ArrowUpRight, No: ArrowDownRight, Void: Minus };

const tones = {
  Yes: "bg-market-up text-on-color",
  No: "bg-market-down text-on-color",
  Void: "bg-elevated text-secondary",
};

function Result({ ended }: { ended: Ended }) {
  const { market, fixture, cutoff, start, final } = ended;
  const Mark = final && marks[final.result];

  return (
    <Button
      size="row"
      tone="plain"
      className="min-h-19 rounded-lg bg-surface p-4"
      render={<MarketLink market={market} isMatch={Boolean(fixture)} />}
    >
      {Mark ? (
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-full ${tones[final.result]}`}
        >
          <Mark size={20} />
        </span>
      ) : (
        <SkeletonBlock className="size-9 shrink-0 rounded-full" />
      )}
      <span className="grid min-w-0 grow gap-1 text-button wrap-anywhere">
        {fixture ? m.home_win(fixture) : "Bitcoin"}
        <span className="text-caption text-secondary">
          {moment(fixture ? cutoff : start)}
        </span>
      </span>
      <span className="shrink-0 text-caption text-secondary">
        {final ? resultLabels[final.result]() : m.pending_result()}
      </span>
      <ChevronRight size={18} className="shrink-0 text-secondary" />
    </Button>
  );
}

export function Results({
  filter,
  setFilter,
}: {
  filter: ResultFilter | "all";
  setFilter: (filter: ResultFilter | "all") => void;
}) {
  const { live } = useProduct();
  const [openedAt, setOpenedAt] = useState(seconds);
  const [limit, setLimit] = useState(PAGE);
  const rounds = useIndex(indexes.rounds, "rounds");
  const football = useIndex(indexes.football, "football");

  const hasFailed = Boolean(rounds.error || football.error);

  const isLoading = [rounds, football].some(
    ({ data, error }) => !data && !error,
  );

  const ended: Ended[] = [
    ...(rounds.data?.rounds ?? []),
    ...(football.data?.matches ?? []),
  ].filter(({ final, cutoff }) => final || cutoff <= live.now);

  const matching = ended.filter(
    ({ final }) => filter === "all" || final?.result === filter,
  );

  const shown = matching
    .filter(({ cutoff }) => cutoff <= openedAt)
    .sort((one, other) => Number(other.cutoff - one.cutoff));

  return (
    <PageSection
      title={m.results()}
      toolbar={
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
    >
      {hasFailed && <p role="status">{m.index_error()}</p>}
      <MarketGrid list={false}>
        {isLoading
          ? ["a", "b", "c", "d", "e", "f"].map((key) => (
              <SkeletonBlock key={key} className="h-19 rounded-lg" />
            ))
          : shown
              .slice(0, limit)
              .map((entry) => <Result key={entry.market} ended={entry} />)}
      </MarketGrid>
      {matching.length > shown.length && (
        <Button
          tone="outline"
          className="justify-self-center"
          onClick={() => setOpenedAt(seconds())}
        >
          {m.new_rounds()}
        </Button>
      )}
      {shown.length > limit && (
        <Button
          tone="ghost"
          className="justify-self-center"
          onClick={() => setLimit(limit + PAGE)}
        >
          {m.show_more()}
        </Button>
      )}
      {!isLoading &&
        !hasFailed &&
        shown.length === 0 &&
        (filter === "all" ? (
          <p>{m.no_results()}</p>
        ) : (
          <EmptyState message={m.empty()}>
            <Button tone="outline" onClick={() => setFilter("all")}>
              {m.reset()}
            </Button>
          </EmptyState>
        ))}
    </PageSection>
  );
}
