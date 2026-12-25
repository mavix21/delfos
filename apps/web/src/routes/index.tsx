import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@delfos/ui/components/button";
import { Badge } from "@delfos/ui/components/surface";
import { Languages, Moon, Sun, RefreshCw, Clock3 } from "lucide-react";
import { useState, useEffect } from "react";
import bitcoin from "../assets/bitcoin.svg";
import panorama from "../assets/panorama.png";
import { m } from "../paraglide/messages.js";
import { getLocale, setLocale } from "../paraglide/runtime.js";
import { findRound } from "../trading/round";
import { resultLabels } from "../trading/round-result";
import { TradePanel } from "../trading/trade-panel";
import { useResult } from "../trading/use-result";

export const Route = createFileRoute("/")({
  component: Market,
});

function Header() {
  const { theme } = Route.useSearch();
  const navigate = Route.useNavigate();
  const dark = theme === "dark";
  const spanish = getLocale() === "es";

  return (
    <header className="flex h-18 items-center gap-1 mobile:h-26 mobile:gap-3">
      <img
        src="/polaris.svg"
        width="36"
        height="36"
        alt="Delfos"
        className="mr-auto size-8 compact:hidden dark:brightness-0 dark:invert"
      />
      <img
        className="mr-auto hidden compact:block compact:w-20 dark:brightness-0 dark:invert mobile:w-36"
        src="/logo.svg"
        width="150"
        height="37"
        alt="Delfos"
      />
      <Badge tone="warm">{m.test_money()}</Badge>
      <Button
        size="small"
        tone="ghost"
        aria-label={spanish ? "English" : "Español"}
        onClick={() => void setLocale(spanish ? "en" : "es")}
      >
        <Languages size={18} className="hidden mobile:block" />
        <span className="hidden mobile:inline">
          {spanish ? "English" : "Español"}
        </span>
        <span className="mobile:hidden">{spanish ? "EN" : "ES"}</span>
      </Button>
      <Button
        size="icon"
        tone="ghost"
        aria-label={dark ? m.light() : m.dark()}
        onClick={() =>
          void navigate({
            search: dark ? {} : { theme: "dark" },
            replace: true,
            resetScroll: false,
          })
        }
      >
        {dark ? <Sun size={20} /> : <Moon size={20} />}
      </Button>
    </header>
  );
}

function seconds() {
  return BigInt(Math.floor(Date.now() / 1000));
}

function countdown(time: bigint) {
  return [time / 60n, time % 60n]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function Market() {
  const [now, setNow] = useState(0n);

  const [response, setResponse] =
    useState<Awaited<ReturnType<typeof findRound>>>();

  const [attempt, setAttempt] = useState(0);
  const [roundKey, setRoundKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const round = response && "round" in response ? response.round : null;
  const market = round?.market ?? null;
  const end = round?.end ?? 0n;
  const [confirmedClosed, setConfirmedClosed] = useState(false);
  const closed = market !== null && (confirmedClosed || now >= end);

  const result = useResult(closed ? market : null);

  function refresh() {
    setAttempt((count) => count + 1);
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNow(seconds()), 1000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    setLoading(true);
    void findRound()
      .then((result) => {
        if (!current) return;
        setNow(seconds());
        setResponse(result);

        if ("round" in result && !result.round.market)
          timer = window.setTimeout(refresh, 15000);
      })
      .catch(() => {
        if (current) setResponse({ error: "LedgerUnavailable" });
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  const status =
    response && "error" in response
      ? response.error === "TradeRejected"
        ? m.market_error()
        : m.network_error()
      : round
        ? m.unlisted()
        : m.finding();

  return (
    <div className="mx-auto flex min-h-dvh max-w-page flex-col px-4 font-body text-body text-primary antialiased nav:px-8 nav:pb-10">
      <Header />
      <main className="flex flex-1 flex-col gap-6 nav:grid nav:flex-none nav:grid-cols-12 nav:items-start nav:gap-8 wide:gap-10">
        <section className="relative isolate flex min-h-64 flex-col justify-between gap-5 overflow-hidden rounded-xl bg-hero-surface p-5 text-on-hero mobile:min-h-80 mobile:gap-8 mobile:p-8 nav:col-span-7 nav:self-stretch wide:p-10">
          <img
            src={panorama}
            alt=""
            className="absolute top-3 -right-1/4 -z-10 w-2/3 mask-l-from-60% mobile:top-1/2 mobile:-right-1/6 mobile:-translate-y-1/2"
            width="483"
            height="356"
          />
          <div className="flex items-center gap-2 text-caption">
            <img src={bitcoin} width="28" height="28" alt="" />
            <span>BTC</span> · {m.five_minutes()}
          </div>
          <h1 className="max-w-3/5 font-display text-title text-balance uppercase mobile:text-display wide:text-hero">
            {m.btc_question()}
          </h1>
          {market && round ? (
            <div className="flex w-fit flex-wrap gap-x-8 gap-y-3 rounded-md bg-hero-surface pr-2 mobile:gap-x-12">
              <div className="grid gap-1.5">
                <span className="text-caption">{m.starting_price()}</span>
                <span className="text-subtitle">
                  {new Intl.NumberFormat(
                    getLocale() === "es" ? "es-PE" : "en-US",
                    { style: "currency", currency: "USD" },
                  ).format(Number(round.opening) / 1e14)}
                </span>
              </div>
              <div className="grid gap-1.5">
                <span className="grid text-caption *:col-start-1 *:row-start-1">
                  <span className={closed ? "invisible" : ""}>
                    {m.time_left()}
                  </span>
                  {closed && <span>{m.result()}</span>}
                </span>
                {closed ? (
                  <span role="status" className="text-subtitle">
                    {result ? resultLabels[result]() : m.checking()}
                  </span>
                ) : (
                  <span className="text-subtitle tabular-nums">
                    {countdown(end - now)}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div
              role="status"
              className="flex w-fit items-center gap-2 rounded-md bg-hero-surface/95 py-1 pr-2 text-button"
            >
              <Clock3 className="shrink-0" size={18} />
              {status}
            </div>
          )}
        </section>
        <TradePanel
          key={roundKey}
          roundAction={
            response && (!market || closed) ? (
              <Button
                className="min-h-14 grow"
                disabled={loading}
                onClick={() => {
                  if (closed) {
                    setConfirmedClosed(false);
                    setResponse(undefined);
                    setRoundKey((value) => value + 1);
                  }

                  refresh();
                }}
              >
                <RefreshCw
                  size={16}
                  className={loading ? "motion-safe:animate-spin" : ""}
                />
                {closed ? m.next_round() : m.check_round()}
              </Button>
            ) : null
          }
          isRoundLoaded={round !== null}
          market={market}
          closed={closed}
          onClosed={() => setConfirmedClosed(true)}
          end={end}
          now={now}
        />
      </main>
    </div>
  );
}
