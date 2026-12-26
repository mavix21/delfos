import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@delfos/ui/components/button";
import { SkeletonText } from "@delfos/ui/components/loading";
import { Badge } from "@delfos/ui/components/surface";
import { TabPanel } from "@delfos/ui/components/tabs";
import { useNavigation } from "../components/navigation";
import type { ReactNode } from "react";
import { AppShell } from "../components/app-shell";
import { MatchHero } from "../markets/football";
import { indexes, useIndex } from "../markets/indexed";
import { Markets } from "../markets/markets";
import { Portfolio } from "../markets/portfolio";
import { Probability, useChart } from "../markets/probability";
import { RoundDetails } from "../markets/round-details";
import { dollarPrice, hours } from "../markets/format";
import { failures } from "../trading/failures";
import bitcoin from "../assets/bitcoin.svg";
import panorama from "../assets/panorama.png";
import { m } from "../paraglide/messages.js";

import { resultLabels } from "../trading/round-result";
import { countdown } from "../trading/round-wait";
import { useTrading } from "../trading/trade-panel";
import { useResult } from "../trading/use-result";
import { useRound } from "../trading/use-round";

const TYPICAL_PRICE = 9_999_900_000_000_000_000n;

export const Route = createFileRoute("/")({
  head: () => ({
    links: [{ rel: "expect", href: "#round-panel", blocking: "render" }],
  }),
  component: Market,
});

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <dt className="text-caption whitespace-nowrap">{label}</dt>
      <dd className="text-subtitle whitespace-nowrap tabular-nums">
        {children}
      </dd>
    </div>
  );
}

function Facts({
  round,
  now,
  isClosed,
  next,
  result,
}: Pick<ReturnType<typeof useRound>, "round" | "now" | "isClosed" | "next"> & {
  result: ReturnType<typeof useResult>;
}) {
  const listed = round?.market ? round : undefined;
  const upcoming = next && "start" in next ? next : undefined;

  if (!listed && upcoming && !upcoming.isOpening)
    return (
      <Fact label={m.next_round_label()}>
        {hours(upcoming.start, upcoming.end)}
      </Fact>
    );

  const end = listed?.end ?? upcoming?.end ?? 0n;

  return (
    <>
      <Fact label={m.starting_price()}>
        <SkeletonText
          tone="hero"
          filler={dollarPrice(TYPICAL_PRICE)}
          label={m.finding()}
        >
          {listed && dollarPrice(listed.opening)}
        </SkeletonText>
      </Fact>
      {isClosed ? (
        <Fact label={m.result()}>
          <span role="status">
            <SkeletonText
              tone="hero"
              filler={m.canceled()}
              label={m.checking_result()}
            >
              {result ? resultLabels[result]() : undefined}
            </SkeletonText>
          </span>
        </Fact>
      ) : (
        <Fact label={m.time_left()}>
          <SkeletonText tone="hero" filler="00:00">
            {end > now ? countdown(end - now) : undefined}
          </SkeletonText>
        </Fact>
      )}
    </>
  );
}

function Market() {
  const { theme = "light" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { section, show, match, openTrade, browse } = useNavigation();
  const live = useRound();
  const { now, round, market, isClosed, next } = live;
  const result = useResult(!match && isClosed ? market : null);
  const details = useIndex(indexes.match, match ? "receipt/" + match : null);
  const receipt = details.data?.market === match ? details.data : undefined;
  const unavailable = match && (details.error || (details.data && !receipt));

  const { panel, choose, account, view, unread, through, isPending, outcome } =
    useTrading(live, receipt);

  const chart = useChart(market, through);
  const matchChart = useChart(receipt?.market ?? null, through);
  const onLive = () => show(match ? "markets" : "live");

  function back() {
    if (choose("buy", "Yes")) browse();
  }

  function select(action: "buy" | "sell", outcome: "Yes" | "No", id?: string) {
    if (choose(action, outcome)) openTrade(id, action === "sell");
    else onLive();
  }

  return (
    <AppShell
      section={
        section === "portfolio"
          ? "portfolio"
          : section === "markets" || match
            ? "markets"
            : "live"
      }
      onSection={(value) => {
        if (match && value === "live") select("buy", "Yes");
        else show(value);
      }}
      theme={theme}
      changeTheme={(theme) =>
        void navigate({
          search: (previous) => ({ ...previous, theme }),
          replace: true,
          resetScroll: false,
        })
      }
      balance={<Badge tone="warm">{m.test_money()}</Badge>}
    >
      {!match && (
        <TabPanel value="markets">
          <Markets
            live={live}
            chart={chart}
            onLive={onLive}
            onOpen={(id) => select("buy", "Yes", id)}
            onBuy={(outcome) => select("buy", outcome)}
          />
        </TabPanel>
      )}
      <TabPanel value={match ? "markets" : "live"} keepMounted>
        <div className="px-4 mobile:px-8">
          <div
            id="round-panel"
            className="mx-auto flex max-w-page flex-col gap-4 nav:grid nav:grid-cols-12 nav:items-start nav:gap-8 nav:pb-10 wide:gap-10"
          >
            {unavailable ? (
              <div className="grid min-h-96 content-center justify-items-center gap-4 nav:col-span-12">
                <p role="status">{m.match_unavailable()}</p>
                <Button onClick={back}>{m.back_markets()}</Button>
              </div>
            ) : match ? (
              <MatchHero
                onBack={back}
                receipt={receipt}
                now={now}
                snapshot={matchChart}
              />
            ) : (
              <section className="relative isolate flex min-h-64 flex-col justify-between gap-3 overflow-hidden rounded-xl bg-hero-surface p-4 text-on-hero mobile:min-h-80 mobile:gap-8 mobile:p-8 nav:col-span-7 nav:self-stretch wide:p-10">
                <div className="flex h-11 items-center gap-2 text-caption">
                  <img src={bitcoin} width="28" height="28" alt="" />
                  <span className="mr-auto whitespace-nowrap">
                    {m.five_minutes()}
                  </span>
                  {market && (
                    <RoundDetails
                      market={market}
                      now={now}
                      trigger={
                        <Button
                          tone="plain"
                          size="text"
                          className="text-caption underline"
                        >
                          {m.round_details()}
                        </Button>
                      }
                    />
                  )}
                </div>
                <div className="relative grid grid-cols-3">
                  <img
                    src={panorama}
                    alt=""
                    className="absolute inset-y-0 -right-4 h-full w-1/3 object-contain object-right mobile:-right-6"
                    width="483"
                    height="356"
                  />
                  <h1 className="relative col-span-2 text-subtitle compact:text-headline text-balance mobile:text-display mobile:font-semibold desktop:text-hero">
                    {m.btc_question()}
                  </h1>
                </div>
                <div className="grid gap-3">
                  {market || !next ? (
                    <Probability snapshot={chart} now={now} />
                  ) : (
                    <div className="h-24" />
                  )}
                  <dl className="flex min-h-12 gap-x-4 mobile:gap-x-12">
                    <Facts
                      round={round}
                      now={now}
                      isClosed={isClosed}
                      next={next}
                      result={outcome ?? result ?? chart.chart?.final?.result}
                    />
                  </dl>
                </div>
              </section>
            )}
            {!unavailable && panel}
          </div>
        </div>
      </TabPanel>
      <TabPanel value="portfolio">
        <Portfolio
          account={account}
          view={view}
          now={now}
          through={through}
          onLive={() => {
            if (match && !isPending && !view?.unsettled) select("buy", "Yes");
            else onLive();

            if (account === null)
              requestAnimationFrame(() =>
                document.getElementById("account")?.focus(),
              );
          }}
          onSell={(outcome, id) => select("sell", outcome, id)}
          isPending={isPending}
          unread={unread ? failures[unread]() : undefined}
        />
      </TabPanel>
    </AppShell>
  );
}
