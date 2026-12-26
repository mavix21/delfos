import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@delfos/ui/components/button";
import { SkeletonText } from "@delfos/ui/components/loading";
import { Badge } from "@delfos/ui/components/surface";
import { Languages, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import bitcoin from "../assets/bitcoin.svg";
import panorama from "../assets/panorama.png";
import { m } from "../paraglide/messages.js";
import { getLocale, setLocale } from "../paraglide/runtime.js";
import { resultLabels } from "../trading/round-result";
import { countdown } from "../trading/round-wait";
import { TradePanel } from "../trading/trade-panel";
import { useResult } from "../trading/use-result";
import { useRound } from "../trading/use-round";

const TYPICAL_PRICE = 9_999_900_000_000_000_000n;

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

const regionalLocale = () => (getLocale() === "es" ? "es-PE" : "en-US");

function dollarPrice(opening: bigint) {
  return new Intl.NumberFormat(regionalLocale(), {
    style: "currency",
    currency: "USD",
  }).format(Number(opening) / 1e14);
}

function hours(start: bigint, end: bigint) {
  return new Intl.DateTimeFormat(regionalLocale(), {
    hour: "numeric",
    minute: "2-digit",
  }).formatRange(Number(start) * 1000, Number(end) * 1000);
}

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
  const { now, round, market, isClosed, hasLeft, next, close, leave } =
    useRound();

  const result = useResult(isClosed ? market : null);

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
          <dl className="flex min-h-12 w-fit gap-x-4 rounded-md bg-hero-surface pr-2 mobile:gap-x-12">
            <Facts
              round={round}
              now={now}
              isClosed={isClosed}
              next={next}
              result={result}
            />
          </dl>
        </section>
        <TradePanel
          isRoundLoaded={round !== null}
          market={market}
          closed={isClosed}
          onClosed={close}
          next={next}
          hasLeft={hasLeft}
          onLeave={leave}
          end={round?.end ?? 0n}
          now={now}
        />
      </main>
    </div>
  );
}
