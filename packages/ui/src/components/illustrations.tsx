import { useId, type ReactNode } from "react";

const emblems = {
  orange: "fill-market-up",
  lavender: "fill-market-down",
};

const shield = "M48 3 90 15v44c0 25-19 41-42 50C25 100 6 84 6 59V15Z";

const star = "M0-8C.8-2 2-.8 8 0 2 .8.8 2 0 8-.8 2-2 .8-8 0-2-.8-.8-2 0-8Z";

const shades = Array.from({ length: 8 }, (_, row) => ({
  row,
  radius: 0.6 + row * 0.42,
}));

const columns = Array.from({ length: 13 }, (_, column) => column);

export function Crest({
  initials,
  tone,
}: {
  initials: string;
  tone: keyof typeof emblems;
}) {
  const outline = useId();

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 96 112"
      className="h-full w-auto shrink-0"
    >
      <clipPath id={outline}>
        <path d={shield} />
      </clipPath>
      <path d={shield} className={emblems[tone]} />
      <g clipPath={`url(#${outline})`} className="fill-on-color">
        {shades.map(({ row, radius }) =>
          columns.map((column) => (
            <circle
              key={column}
              cx={column * 8 + (row % 2) * 4}
              cy={62 + row * 7}
              r={radius}
            />
          )),
        )}
      </g>
      <path
        d="M48 11 82 21v38c0 20-15 33-34 41C29 92 14 79 14 59V21Z"
        className="stroke-on-color"
        strokeWidth="2"
        fill="none"
      />
      <path d="M14 38h68v30H14Z" className={emblems[tone]} />
      <text
        x="48"
        y="64"
        textAnchor="middle"
        fontSize="28"
        className="fill-on-color font-display"
      >
        {initials}
      </text>
    </svg>
  );
}

const stars = [
  { x: 60, y: 46, size: 1.1 },
  { x: 584, y: 60, size: 0.7 },
  { x: 540, y: 262, size: 1.2 },
  { x: 108, y: 250, size: 0.6 },
  { x: 402, y: 26, size: 0.5 },
];

export function Pitch({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate grid place-items-center">
      <svg
        aria-hidden="true"
        viewBox="0 0 640 300"
        fill="none"
        className="absolute inset-0 -z-10 size-full"
      >
        <g className="stroke-on-hero/20" strokeWidth="2">
          <path d="M320 12v276M24 12h592v276H24Z" />
          <path d="M24 78h78v144H24M616 78h-78v144h78" />
          <path d="M102 116a44 44 0 0 1 0 68M538 116a44 44 0 0 0 0 68" />
        </g>
        <circle
          cx="320"
          cy="150"
          r="92"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="0 9"
          className="stroke-on-hero/40"
        />
        <path
          className="fill-market-up"
          d="M320 44a106 106 0 0 0-92 159 122 122 0 0 1 92-159Z"
        />
        <path
          className="fill-market-down"
          d="M320 256a106 106 0 0 0 92-159 122 122 0 0 1-92 159Z"
        />
        {stars.map(({ x, y, size }) => (
          <path
            key={x}
            d={star}
            transform={`translate(${x} ${y}) scale(${size})`}
            className="fill-on-hero"
          />
        ))}
      </svg>
      {children}
    </div>
  );
}

const slopes = {
  up: { path: "M12 76C120 76 190 20 308 20", from: 76, to: 20 },
  down: { path: "M12 20C120 20 190 76 308 76", from: 20, to: 76 },
  flat: { path: "M12 48H308", from: 48, to: 48 },
};

const trails = {
  up: { line: "stroke-market-up", end: "fill-market-up" },
  down: { line: "stroke-market-down", end: "fill-market-down" },
  flat: { line: "stroke-market-down", end: "fill-market-down" },
};

export type Direction = keyof typeof slopes;

export function Slope({ direction }: { direction: Direction | null }) {
  const { path, from, to } = slopes[direction ?? "flat"];
  const { line, end } = trails[direction ?? "flat"];

  return (
    <svg aria-hidden="true" viewBox="0 0 320 96" fill="none" className="w-full">
      <path
        d={`M12 ${from}H308`}
        strokeDasharray="3 5"
        className="stroke-on-hero/40"
      />
      {direction && (
        <>
          <path
            d={path}
            pathLength="1"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray="1"
            className={`motion-safe:animate-draw ${line}`}
          />
          <circle cx="308" cy={to} r="7" className={end} />
        </>
      )}
      <circle cx="12" cy={from} r="5" className="fill-on-hero" />
    </svg>
  );
}
