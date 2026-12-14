import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Button } from "@delfos/ui/components/button";
import { Input } from "@delfos/ui/components/fields";
import { Sheet } from "@delfos/ui/components/overlays";
import { Segments } from "@delfos/ui/components/segments";
import {
  MarketCard,
  RoundBanner,
  symbols,
  type Market,
  type Outcome,
} from "../components/market";
import { LayoutGrid, List, Search, X } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages.js";
import { PageSection, EmptyState } from "../components/layout";
import { MarketGrid, MarketToolbar } from "../components/market-browser";
import { Card } from "@delfos/ui/components/surface";
import { TradePanel } from "../components/panels";
import { PriceChart } from "../components/price-chart";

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

export function Markets({ live = false }: { live?: boolean }) {
  const [category, setCategory] = useState("all");
  const [layout, setLayout] = useState("cards");
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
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
        up={m.up()}
        down={m.down()}
        chart={<PriceChart />}
        asset="Bitcoin"
        symbol={symbols.bitcoin}
        remaining="01:18"
        price="$96,420.50"
        change="+$20.50"
        yes={58}
        onChoose={(outcome) =>
          choose({ question: m.above(), yes: 58, outcome, round: true })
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
            >
              <Button
                size="icon"
                tone="ghost"
                aria-label={m.search()}
                aria-expanded={search}
                onClick={() => {
                  setSearch(!search);
                  setQuery("");
                }}
              >
                {search ? <X /> : <Search />}
              </Button>
              <Segments
                variant="layout"
                label={m.layout()}
                options={[
                  {
                    value: "cards",
                    label: (
                      <>
                        <LayoutGrid size={20} />
                        <VisuallyHidden>{m.cards()}</VisuallyHidden>
                      </>
                    ),
                  },
                  {
                    value: "list",
                    label: (
                      <>
                        <List size={20} />
                        <VisuallyHidden>{m.list()}</VisuallyHidden>
                      </>
                    ),
                  },
                ]}
                value={layout}
                onChange={setLayout}
              />
            </MarketToolbar>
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
          <MarketGrid list={layout === "list"}>
            {markets.map((market) => (
              <MarketCard
                list={layout === "list"}
                yesLabel={m.yes()}
                noLabel={m.no()}
                key={market.question}
                market={market}
                onChoose={(outcome) =>
                  choose({
                    question: market.question,
                    yes: market.yes,
                    outcome,
                    round: false,
                  })
                }
              />
            ))}
          </MarketGrid>
          {markets.length === 0 && (
            <EmptyState message={m.empty()}>
              <Button
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                }}
              >
                {m.reset()}
              </Button>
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
