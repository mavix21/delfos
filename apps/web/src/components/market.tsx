import { Button } from "@delfos/ui/components/button";
import { VisuallyHidden } from "@delfos/ui/components/layout";
import type { ReactElement, ReactNode } from "react";

import bitcoin from "../assets/bitcoin.svg";
import ethereum from "../assets/ethereum.svg";
import football from "../assets/football.svg";
import music from "../assets/music.svg";
import panorama from "../assets/panorama.png";
import sunrise from "../assets/sunrise.png";

export const symbols = { bitcoin, football, ethereum, music };

export type Outcome = "yes" | "no";

export function MarketCard({
  symbol,
  question,
  title,
  chance,
  ends,
  aside,
  list = false,
  children,
}: {
  symbol: keyof typeof symbols;
  question: string;
  title: ReactElement;
  chance: ReactNode;
  ends: ReactNode;
  aside?: ReactNode;
  list?: boolean;
  children: ReactNode;
}) {
  return (
    <article
      className={
        list
          ? "flex min-h-24 items-center gap-3 py-3"
          : "flex min-h-44 flex-col justify-between gap-3 rounded-lg bg-surface p-4 mobile:min-h-52"
      }
    >
      <div className="flex w-full min-w-0 items-center gap-3">
        <img
          className="size-11 shrink-0"
          src={symbols[symbol]}
          width="44"
          height="44"
          alt=""
        />
        <div className="min-w-0 flex-1">
          <h3 className="flex">
            <Button
              tone="plain"
              size="text"
              className="max-w-60 text-balance text-button wrap-anywhere"
              render={title}
            >
              {question}
            </Button>
          </h3>
          {list && (
            <span className="text-caption text-secondary tabular-nums mobile:hidden">
              {ends}
            </span>
          )}
        </div>
        {chance}
      </div>
      <div
        className={
          list
            ? "hidden w-64 shrink-0 justify-between gap-3 mobile:flex"
            : "flex justify-between"
        }
      >
        <span className="text-caption whitespace-nowrap text-secondary tabular-nums">
          {ends}
        </span>
        {aside}
      </div>
      <div
        className={
          list
            ? "hidden w-40 shrink-0 grid-cols-2 gap-2 mobile:grid"
            : "grid grid-cols-2 gap-2"
        }
      >
        {children}
      </div>
    </article>
  );
}

export function Chance({ value }: { value: number }) {
  return (
    <div className="grid shrink-0 justify-items-end gap-1 text-subtitle tabular-nums">
      {Math.round(value)}%
      <svg
        aria-hidden="true"
        width="48"
        height="4"
        viewBox="0 0 50 5"
        preserveAspectRatio="none"
        className="rounded-full bg-hairline"
      >
        <rect width={value / 2} height="5" rx="2.5" fill="currentColor" />
      </svg>
    </div>
  );
}

export function OutcomeButtons({
  question,
  yes,
  no,
  onChoose,
}: {
  question: string;
  yes: ReactNode;
  no: ReactNode;
  onChoose: (outcome: Outcome) => void;
}) {
  return (
    <>
      <Button size="block" tone="peach" onClick={() => onChoose("yes")}>
        {yes}
        <VisuallyHidden> · {question}</VisuallyHidden>
      </Button>
      <Button size="block" tone="iris" onClick={() => onChoose("no")}>
        {no}
        <VisuallyHidden> · {question}</VisuallyHidden>
      </Button>
    </>
  );
}

export function RoundBanner({
  actions,
  question,
  chart,
  remaining,
}: {
  actions: ReactNode;
  question: string;
  chart: ReactNode;
  remaining: ReactNode;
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
            src={bitcoin}
            width="48"
            height="48"
            alt=""
          />
          <h2 className="text-subtitle mobile:text-headline wide:text-title mobile:font-semibold">
            Bitcoin
          </h2>
          <div className="ml-auto shrink-0 desktop:mr-8">{remaining}</div>
        </div>
        <p className="mt-4 mb-6 max-w-2/3 mobile:col-start-1 text-subtitle text-balance compact:text-headline mobile:my-0 mobile:max-w-full tablet:text-subtitle wide:text-headline">
          {question}
        </p>
        <div className="mobile:col-start-2 mobile:row-span-3 mobile:row-start-1">
          {chart}
        </div>
        <div className="mt-auto grid grid-cols-2 mobile:col-start-1 gap-2 mobile:mt-0">
          {actions}
        </div>
      </div>
    </section>
  );
}
