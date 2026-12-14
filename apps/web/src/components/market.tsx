import { VisuallyHidden } from "@delfos/ui/components/layout";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { Button } from "@delfos/ui/components/button";
import { Badge, NumberDisplay } from "@delfos/ui/components/surface";
import bitcoin from "../assets/bitcoin.svg";
import football from "../assets/football.svg";
import ethereum from "../assets/ethereum.svg";
import music from "../assets/music.svg";
import type { ReactNode } from "react";

import panorama from "../assets/panorama.png";
import sunrise from "../assets/sunrise.png";

export const symbols = { bitcoin, football, ethereum, music };

export type Market = {
  symbol: "football" | "bitcoin" | "ethereum" | "music";
  question: string;
  yes: number;
  end: string;
  volume: string;
};

export type Outcome = "yes" | "no";

export function MarketCard({
  market,
  yesLabel,
  noLabel,
  list = false,
  onChoose,
}: {
  market: Market;
  yesLabel: string;
  noLabel: string;
  list?: boolean;
  onChoose: (outcome: Outcome) => void;
}) {
  return (
    <article
      className={
        list
          ? "flex items-center gap-3 border-b border-hairline py-3"
          : "flex min-h-44 flex-col justify-between gap-3 rounded-lg bg-surface p-4 mobile:min-h-52"
      }
    >
      <div className="flex w-full min-w-0 items-center gap-3">
        <img
          className="size-11 shrink-0"
          src={symbols[market.symbol]}
          width="44"
          height="44"
          alt=""
        />
        <div className="min-w-0 flex-1">
          <h2 className="flex">
            <Button
              tone="plain"
              size="text"
              className="max-w-48 text-balance text-button"
              onClick={() => onChoose("yes")}
            >
              {market.question}
            </Button>
          </h2>
          {list && (
            <span className="text-caption text-secondary mobile:hidden">
              {market.end}
            </span>
          )}
        </div>
        <div className="grid justify-items-end gap-1 text-subtitle tabular-nums">
          {market.yes}%
          <svg
            aria-hidden="true"
            width="48"
            height="4"
            viewBox="0 0 50 5"
            preserveAspectRatio="none"
            className="rounded-full bg-hairline"
          >
            <rect
              width={market.yes / 2}
              height="5"
              rx="2.5"
              fill="currentColor"
            />
          </svg>
        </div>
      </div>
      <div
        className={
          list
            ? "hidden w-48 shrink-0 justify-between mobile:flex"
            : "flex justify-between"
        }
      >
        <span className="text-caption whitespace-nowrap text-secondary">
          {market.end}
        </span>
        <span className="font-mono text-mono text-secondary">
          Vol. {market.volume}
        </span>
      </div>
      <div
        className={
          list
            ? "hidden w-40 shrink-0 grid-cols-2 gap-2 mobile:grid"
            : "grid grid-cols-2 gap-2"
        }
      >
        <Button size="block" tone="peach" onClick={() => onChoose("yes")}>
          {yesLabel}
          {!list && <span>{market.yes}¢</span>}
          <VisuallyHidden> · {market.question}</VisuallyHidden>
        </Button>
        <Button size="block" tone="iris" onClick={() => onChoose("no")}>
          {noLabel}
          {!list && <span>{100 - market.yes}¢</span>}
          <VisuallyHidden> · {market.question}</VisuallyHidden>
        </Button>
      </div>
    </article>
  );
}

export function RoundBanner({
  onChoose,
  up,
  down,
  question,
  chart,
  asset,
  symbol,
  price,
  change,
  remaining,
  yes,
}: {
  onChoose: (outcome: Outcome) => void;
  up: string;
  down: string;
  question: string;
  chart: ReactNode;
  asset: string;
  symbol: string;
  price: string;
  change: string;
  remaining: string;
  yes: number;
}) {
  return (
    <section className="overflow-hidden bg-hero-surface mobile:px-8 text-on-hero max-mobile:mx-4 max-mobile:rounded-lg max-mobile:dark:bg-surface">
      <div className="relative isolate mx-auto flex min-h-72 max-w-page flex-col p-4 mobile:grid mobile:min-h-88 mobile:grid-cols-2 mobile:content-center mobile:items-center mobile:gap-x-8 mobile:gap-y-6 mobile:p-0 tablet:grid-cols-3 wide:gap-x-12">
        <img
          src={panorama}
          alt=""
          className="absolute top-1/2 left-2/3 ml-8 -z-10 hidden w-3/8 -translate-y-1/2 tablet:block"
          width="483"
          height="356"
        />
        <img
          src={sunrise}
          alt=""
          className="absolute top-0 right-0 -z-10 max-compact:w-40 mobile:hidden"
          width="202"
          height="190"
        />
        <div className="flex items-center gap-2 wide:gap-4">
          <img
            className="size-7 mobile:size-12"
            src={symbol}
            width="48"
            height="48"
            alt=""
          />
          <h2 className="text-subtitle mobile:font-display mobile:text-display wide:text-hero mobile:uppercase">
            {asset}
          </h2>
          <div className="ml-auto shrink-0 desktop:mr-8">
            <Badge tone="live">{remaining}</Badge>
          </div>
        </div>
        <p className="mt-4 mb-6 max-w-2/3 mobile:col-start-1 text-subtitle text-balance compact:text-headline mobile:my-0 mobile:max-w-full tablet:text-subtitle wide:text-headline">
          {question}
        </p>
        <div className="mobile:col-start-2 mobile:row-span-3 mobile:row-start-1">
          <div className="flex items-baseline gap-4 text-button tabular-nums mobile:text-headline wide:text-title wide:font-semibold">
            <NumberDisplay value={price} />
            <span className="font-mono text-mono text-market-down">
              <NumberDisplay value={change} />
            </span>
          </div>
          {chart}
        </div>
        <div className="mt-auto grid grid-cols-2 mobile:col-start-1 gap-2 mobile:mt-0">
          <Button
            size="choice"
            className="focus-visible:outline-on-hero"
            tone="orange"
            onClick={() => onChoose("yes")}
          >
            <ArrowUpRight size={20} />
            {up}
            <span className="ml-auto">{yes}¢</span>
          </Button>
          <Button
            size="choice"
            className="focus-visible:outline-on-hero"
            tone="lavender"
            onClick={() => onChoose("no")}
          >
            <ArrowDownRight size={20} />
            {down}
            <span className="ml-auto">{100 - yes}¢</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
