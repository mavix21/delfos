import type { Fixing, Receipt } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { type Direction, Slope } from "@delfos/ui/components/illustrations";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";
import { RecordLink, RecordList } from "@delfos/ui/components/record";
import { Card } from "@delfos/ui/components/surface";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Crosshair,
  FileCheck,
  FileCode,
  FilePlus,
  Minus,
  X,
} from "lucide-react";
import type { ReactNode } from "react";

import bitcoin from "../assets/bitcoin.svg";
import { EmptyState } from "../components/layout";
import { m } from "../paraglide/messages.js";
import { useProduct } from "../product";
import { contractUrl, transactionUrl } from "../trading/explorer";
import { ResultDial, resultLabels } from "../trading/round-result";
import { countdown } from "../trading/round-wait";
import { dollarPrice, moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { type MarketId, Probability, useChart } from "./probability";

type Prices = typeof Fixing.Type;

type Round = typeof Receipt.Type;

const verdicts = {
  Agreeing: { label: m.check_agreed, Mark: Check },
  Divergent: { label: m.check_diverged, Mark: X },
  Stale: { label: m.check_stale, Mark: Minus },
  Late: { label: m.check_not_counted, Mark: Minus },
  Future: { label: m.check_not_counted, Mark: Minus },
  Invalid: { label: m.check_not_counted, Mark: Minus },
};

const unavailable = { label: m.check_unavailable, Mark: Minus, price: null };

const headlines = {
  Yes: m.btc_higher,
  No: m.btc_not_higher,
  Void: m.round_canceled,
};

function check(fixing: Prices, source: "redstone" | "chainlink") {
  const reading = fixing[source];

  if (reading[0] === "Unavailable") return unavailable;
  const [, [verdict], value] = reading;

  return {
    ...verdicts[verdict],
    price:
      "price" in value
        ? dollarPrice(value.price, Number(value.decimals))
        : dollarPrice(value.answer, 18),
  };
}

function direction({ opening, closing, final }: Round): Direction | null {
  if (!closing || final?.result === "Void") return null;

  if (closing.primary.price === opening.primary.price) return "flat";

  return closing.primary.price > opening.primary.price ? "up" : "down";
}

function Source({
  icon,
  name,
  children,
}: {
  icon: ReactNode;
  name: string;
  children: ReactNode;
}) {
  return (
    <li className="grid gap-2 py-4 first:pt-0 last:pb-0">
      <h3 className="flex items-center gap-3 text-button">
        <span
          aria-hidden="true"
          className="grid size-9 place-items-center rounded-full bg-elevated"
        >
          {icon}
        </span>
        {name}
      </h3>
      <dl className="grid grid-cols-2 gap-4 pl-12 text-caption tabular-nums">
        {children}
      </dl>
    </li>
  );
}

function Reading({
  label,
  price,
  note,
}: {
  label: string;
  price: string | null;
  note: string;
}) {
  return (
    <div className="grid content-start gap-1">
      <dt className="text-secondary">{label}</dt>
      {price && <dd className="text-button">{price}</dd>}
      <dd className="text-small text-secondary">{note}</dd>
    </div>
  );
}

function Sources({ round: { opening, closing } }: { round: Round }) {
  const fixings = [
    { label: m.starting_price(), fixing: opening },
    ...(closing ? [{ label: m.price_end(), fixing: closing }] : []),
  ];

  return (
    <ul className="divide-y divide-hairline">
      <Source icon={<Crosshair size={18} />} name="Reflector">
        {fixings.map(({ label, fixing }) => (
          <Reading
            key={label}
            label={label}
            price={dollarPrice(fixing.primary.price)}
            note={m.sets_price()}
          />
        ))}
      </Source>
      {(["redstone", "chainlink"] as const).map((source) => {
        const { Mark } = check(closing ?? opening, source);

        return (
          <Source
            key={source}
            icon={<Mark size={18} />}
            name={source === "redstone" ? "RedStone" : "Chainlink"}
          >
            {fixings.map(({ label, fixing }) => {
              const checked = check(fixing, source);

              return (
                <Reading
                  key={label}
                  label={label}
                  price={checked.price}
                  note={checked.label()}
                />
              );
            })}
          </Source>
        );
      })}
    </ul>
  );
}

function Outcome({ round, now }: { round: Round; now: bigint }) {
  const { final, cutoff } = round;

  return (
    <div
      key={final?.result ?? "open"}
      className="grid content-center justify-items-center gap-3 text-center"
    >
      <ResultDial result={final?.result ?? null} />
      <h1 className="text-headline text-balance mobile:text-title mobile:font-semibold">
        {final
          ? headlines[final.result]()
          : now >= cutoff
            ? m.round_checking()
            : m.round_running()}
      </h1>
      <p className="min-h-9 text-caption text-balance text-print-silver tabular-nums">
        {!final
          ? now < cutoff && m.closes_in({ time: countdown(cutoff - now) })
          : final.result === "Void"
            ? `${final.reason === "MissingClose" ? m.missing_close() : m.divergence()} ${m.void_payout()}`
            : m.outcome_won({ outcome: resultLabels[final.result]() })}
      </p>
    </div>
  );
}

function PriceMove({ round }: { round: Round }) {
  const { opening, closing } = round;

  return (
    <div className="grid gap-2">
      <Slope direction={direction(round)} />
      <dl className="flex justify-between gap-4 tabular-nums">
        <div className="grid gap-1">
          <dt className="text-caption text-print-silver">
            {m.starting_price()}
          </dt>
          <dd className="text-subtitle">
            {dollarPrice(opening.primary.price)}
          </dd>
        </div>
        <div className="grid justify-items-end gap-1">
          <dt className="text-caption text-print-silver">{m.price_end()}</dt>
          <dd className="text-subtitle">
            {closing ? dollarPrice(closing.primary.price) : "—"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function RoundPage({ market }: { market: MarketId }) {
  const { now } = useProduct().live;
  const { data, error } = useIndex(indexes.receipt, "receipt/" + market);
  const snapshot = useChart(market);
  const round = data?.market === market ? data : undefined;

  if (error)
    return (
      <EmptyState message={m.round_unavailable()}>
        <Button render={<Link to="/results" />}>{m.back_results()}</Button>
      </EmptyState>
    );

  return (
    <div className="px-4 pb-8 mobile:px-8">
      <div className="mx-auto grid max-w-page grid-cols-1 items-start gap-4 nav:grid-cols-12 nav:gap-8 wide:gap-10">
        <section className="grid gap-6 rounded-xl bg-hero-surface p-4 text-on-hero mobile:p-8 nav:col-span-7 wide:p-10">
          <div className="flex h-11 items-center justify-between gap-2 text-caption">
            <Button
              tone="plain"
              size="text"
              className="gap-2 text-caption"
              aria-label={m.back_results()}
              render={<Link to="/results" />}
            >
              <ArrowLeft size={18} />
              <img src={bitcoin} width="28" height="28" alt="" />
              {m.five_minutes()}
            </Button>
            <span className="w-32 shrink-0 text-right tabular-nums">
              <SkeletonText tone="hero" filler="Dec 00, 00:00 PM">
                {round && moment(round.start)}
              </SkeletonText>
            </span>
          </div>
          <div className="grid min-h-64 content-center">
            {round ? (
              <Outcome round={round} now={now} />
            ) : (
              <SkeletonBlock tone="hero" className="h-64 rounded-md" />
            )}
          </div>
          <div className="grid min-h-48 content-center nav:min-h-64">
            {round ? (
              <PriceMove round={round} />
            ) : (
              <SkeletonBlock tone="hero" className="h-48 rounded-md nav:h-64" />
            )}
          </div>
          <Probability snapshot={snapshot} now={now} />
        </section>
        <div className="grid grid-cols-1 gap-4 nav:col-span-5 nav:gap-8">
          <Card title={m.price_check()}>
            <p className="text-caption text-pretty text-secondary">
              {m.price_check_note()}
            </p>
            <div className="grid min-h-96">
              {round ? (
                <Sources round={round} />
              ) : (
                <SkeletonBlock className="h-96 rounded-md" />
              )}
            </div>
          </Card>
          <Card title={m.public_record()}>
            <div className="grid min-h-42 content-start">
              {round ? (
                <RecordList>
                  <RecordLink
                    icon={<FileCode size={18} />}
                    href={contractUrl(market)}
                  >
                    {m.record_contract()}
                  </RecordLink>
                  <RecordLink
                    icon={<FilePlus size={18} />}
                    href={transactionUrl(round.listedBy)}
                  >
                    {m.record_round()}
                  </RecordLink>
                  {round.final && (
                    <RecordLink
                      icon={<FileCheck size={18} />}
                      href={transactionUrl(round.final.transaction)}
                    >
                      {m.record_result()}
                    </RecordLink>
                  )}
                </RecordList>
              ) : (
                <SkeletonBlock className="h-42 rounded-md" />
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
