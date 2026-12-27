import { useMarketSearch } from "../components/market-search";
import { usePreferences } from "../preferences";
import { Button } from "@delfos/ui/components/button";
import { Input } from "@delfos/ui/components/fields";
import { Sheet } from "@delfos/ui/components/overlays";
import { Segments } from "@delfos/ui/components/segments";
import {
  Chance,
  MarketCard,
  OutcomeButtons,
  RoundBanner,
  type Outcome,
  type symbols,
} from "../components/market";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages.js";
import { PageSection, EmptyState } from "../components/layout";
import { MarketGrid, MarketToolbar } from "../components/market-browser";
import { Badge, Card, NumberDisplay } from "@delfos/ui/components/surface";
import { TradePanel } from "../components/panels";
import { PriceChart } from "../components/price-chart";

type Market = {
  symbol: keyof typeof symbols;
  question: string;
  yes: number;
  end: string;
  volume: string;
};

function sampleMarkets(): Market[] {
  return [
    {
      symbol: "football",
      question: m.arsenal(),
      yes: 58,
      end: m.dec26(),
      volume: "$31.7k",
    },
    {
      symbol: "ethereum",
      question: m.ether(),
      yes: 62,
      end: "5 min",
      volume: "$9.2k",
    },
    {
      symbol: "music",
      question: m.album(),
      yes: 34,
      end: m.dec31(),
      volume: "$26.1k",
    },
    {
      symbol: "bitcoin",
      question: m.bitcoin_next(),
      yes: 41,
      end: "5 min",
      volume: "$4.1k",
    },
    {
      symbol: "bitcoin",
      question: m.bitcoin_year(),
      yes: 34,
      end: m.dec31(),
      volume: "$48.9k",
    },
    {
      symbol: "football",
      question: m.city(),
      yes: 68,
      end: m.jan1(),
      volume: "$22.0k",
    },
  ];
}

type Selection = {
  question: string;
  yes: number;
  outcome: Outcome;
  round: boolean;
};

export const Live = () => <Markets live />;

export function Markets({ live = false }: { live?: boolean }) {
  const { layout, setLayout } = usePreferences();

  const {
    query,
    setQuery,
    isSearching,
    toggleSearch,
    reset,
    category,
    setCategory,
  } = useMarketSearch();

  const [selection, setSelection] = useState<Selection | null>(null);
  const [open, setOpen] = useState(false);

  function choose(selection: Selection) {
    setSelection(selection);
    setOpen(true);
  }

  const markets = sampleMarkets().filter(({ symbol, question }) => {
    const group = {
      football: "football",
      music: "culture",
      bitcoin: "prices",
      ethereum: "prices",
    }[symbol];

    return (
      (category === "all" || category === group) &&
      question.toLowerCase().includes(query.trim().toLowerCase())
    );
  });

  return (
    <>
      <RoundBanner
        question={m.above()}
        remaining={<Badge tone="live">01:18</Badge>}
        chart={
          <>
            <div className="flex items-baseline gap-4 text-button tabular-nums mobile:text-headline wide:text-title wide:font-semibold">
              <NumberDisplay value="$96,420.50" />
              <span className="font-mono text-mono text-market-down">
                <NumberDisplay value="+$20.50" />
              </span>
            </div>
            <PriceChart />
          </>
        }
        actions={
          <>
            <Button
              size="choice"
              className="focus-visible:outline-on-hero"
              tone="orange"
              onClick={() =>
                choose({
                  question: m.above(),
                  yes: 58,
                  outcome: "yes",
                  round: true,
                })
              }
            >
              <ArrowUpRight size={20} />
              {m.up()}
              <span className="ml-auto">58¢</span>
            </Button>
            <Button
              size="choice"
              className="focus-visible:outline-on-hero"
              tone="lavender"
              onClick={() =>
                choose({
                  question: m.above(),
                  yes: 58,
                  outcome: "no",
                  round: true,
                })
              }
            >
              <ArrowDownRight size={20} />
              {m.down()}
              <span className="ml-auto">42¢</span>
            </Button>
          </>
        }
      />
      {live ? (
        <PageSection title={m.live()} narrow>
          <Card>
            <TradePanel initialOutcome="yes" yes={58} round />
          </Card>
        </PageSection>
      ) : (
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
                  options={[
                    { value: "all", label: m.all() },
                    { value: "prices", label: m.prices() },
                    { value: "football", label: m.football() },
                    { value: "culture", label: m.culture() },
                  ]}
                  value={category}
                  onChange={setCategory}
                />
              }
            />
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
          <MarketGrid list={layout === "list"}>
            {markets.map(({ symbol, question, yes, end, volume }) => {
              const trade = (outcome: Outcome) =>
                choose({ question, yes, outcome, round: false });

              return (
                <MarketCard
                  key={question}
                  list={layout === "list"}
                  symbol={symbol}
                  question={question}
                  title={<button type="button" onClick={() => trade("yes")} />}
                  chance={<Chance value={yes} />}
                  ends={end}
                  aside={
                    <span className="font-mono text-mono text-secondary">
                      Vol. {volume}
                    </span>
                  }
                >
                  <OutcomeButtons
                    question={question}
                    yes={
                      <>
                        {m.yes()} <span>{yes}¢</span>
                      </>
                    }
                    no={
                      <>
                        {m.no()} <span>{100 - yes}¢</span>
                      </>
                    }
                    onChoose={trade}
                  />
                </MarketCard>
              );
            })}
          </MarketGrid>
          {markets.length === 0 && (
            <EmptyState message={m.empty()}>
              <Button onClick={reset}>{m.reset()}</Button>
            </EmptyState>
          )}
        </PageSection>
      )}

      {selection && (
        <Sheet
          open={open}
          onOpenChange={setOpen}
          onOpenChangeComplete={(visible) => {
            if (!visible) setSelection(null);
          }}
          title={selection.question}
          closeLabel={m.close()}
        >
          <TradePanel
            initialOutcome={selection.outcome}
            yes={selection.yes}
            round={selection.round}
          />
        </Sheet>
      )}
    </>
  );
}
