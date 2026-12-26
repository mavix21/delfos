import type { Chart } from "@delfos/indexer/responses";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { m } from "../paraglide/messages.js";
import { hours, probability } from "./format";
import { indexes, useIndex } from "./indexed";

export type MarketId = typeof Chart.Type.market;

function curve(
  { points, start, cutoff, final }: typeof Chart.Type,
  now: bigint,
) {
  const x = (time: string) =>
    Math.max(
      0,
      Math.min(
        1000,
        (Date.parse(time) - Number(start) * 1000) / Number(cutoff - start),
      ),
    );

  let range = 100;

  for (const point of points)
    range = Math.max(range, Math.abs(point.probabilityBps - 5000));

  const y = (bps: number) => 52 - ((bps - 5000) * 48) / range;

  const [seed, ...trades] = points;

  const until = final
    ? 1000
    : Math.max(
        x((trades.at(-1) ?? seed).closedAt),
        Math.min(1000, (Number(now - start) * 1000) / Number(cutoff - start)),
      );

  const changes = trades.map(
    (point) => `H${x(point.closedAt)} V${y(point.probabilityBps)}`,
  );

  const line = `M${x(seed.closedAt)} ${y(seed.probabilityBps)} ${changes.join(" ")} H${until}`;

  const marks = points
    .map((point) => `M${x(point.closedAt)} ${y(point.probabilityBps)} h0.01`)
    .join(" ");

  return { line, marks };
}

export function useChart(market: MarketId | null, through = 0) {
  const { data, error } = useIndex(
    indexes.chart,
    market && "chart/" + market,
    through,
  );

  const chart = data?.market === market ? data : undefined;

  return { chart, error };
}

export function Probability({
  snapshot: { chart, error },
  now,
}: {
  snapshot: ReturnType<typeof useChart>;
  now: bigint;
}) {
  const latest = chart?.points.at(-1);

  if (!chart || !latest)
    return (
      <div className="grid h-24 items-center">
        {error ? (
          <p className="text-caption">
            {error === "missing" ? m.no_data() : m.index_error()}
          </p>
        ) : (
          <SkeletonBlock className="h-20 rounded-md" tone="hero" />
        )}
      </div>
    );

  const { line, marks } = curve(chart, now);

  return (
    <figure className="grid h-24 content-between gap-2 tabular-nums">
      <figcaption className="flex items-center justify-between gap-2 text-caption">
        {m.probability()}{" "}
        <strong className="grow text-right text-subtitle">
          {probability(latest.probabilityBps)}
        </strong>
      </figcaption>
      <svg
        viewBox="0 0 1000 104"
        preserveAspectRatio="none"
        className="h-10 w-full"
        aria-hidden="true"
      >
        <path
          d="M0 52H1000"
          className="stroke-on-hero/30"
          strokeDasharray="3 4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={line}
          className="stroke-market-up"
          fill="none"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={marks}
          className="stroke-market-up"
          strokeLinecap="square"
          vectorEffect="non-scaling-stroke"
          strokeWidth="6"
        />
      </svg>
      <span className="text-right text-small text-print-silver">
        {!chart.fixture && hours(chart.start, chart.cutoff)}
      </span>
    </figure>
  );
}
