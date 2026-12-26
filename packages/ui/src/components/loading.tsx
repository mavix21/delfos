import type { ReactNode } from "react";
import { VisuallyHidden } from "./layout";

const blocks = {
  surface: "bg-elevated",
  hero: "bg-on-hero/15",
};

const sheens = {
  surface: "via-surface/70",
  hero: "via-on-hero/20",
};

export function SkeletonBlock({
  className,
  tone = "surface",
  isStill = false,
}: {
  className: string;
  tone?: keyof typeof blocks;
  isStill?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative block overflow-hidden ${blocks[tone]} ${className}`}
    >
      {!isStill && (
        <span
          className={`absolute inset-0 -translate-x-full bg-linear-to-r from-transparent to-transparent motion-safe:animate-shimmer ${sheens[tone]}`}
        />
      )}
    </span>
  );
}

export function SkeletonText({
  filler,
  label,
  tone = "surface",
  children,
}: {
  filler: string;
  label?: string;
  tone?: keyof typeof blocks;
  children?: ReactNode;
}) {
  if (children !== undefined)
    return (
      <span key="content" className="motion-safe:animate-update">
        {children}
      </span>
    );

  return (
    <span key="skeleton" className="relative inline-block">
      {label && <VisuallyHidden>{label}</VisuallyHidden>}
      <span aria-hidden="true" className="invisible">
        {filler}
      </span>
      <span className="absolute inset-x-0 inset-y-1/12">
        <SkeletonBlock tone={tone} className="h-full rounded-sm" />
      </span>
    </span>
  );
}

export function Spinner({ size }: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      className="shrink-0 motion-safe:animate-spinner motion-reduce:animate-breathe"
    >
      <path d="M10 2a8 8 0 0 1 8 8" />
      <path d="M10 18a8 8 0 0 1-8-8" opacity="0.45" />
    </svg>
  );
}

export function PolarStar() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 36 36"
      fill="currentColor"
      className="size-2/5"
    >
      <path
        fillRule="evenodd"
        d="M18 0c1.8 13.5 4.5 16.2 18 18-13.5 1.8-16.2 4.5-18 18-1.8-13.5-4.5-16.2-18-18C13.5 16.2 16.2 13.5 18 0Zm0 14.4L14.4 18l3.6 3.6 3.6-3.6-3.6-3.6Z"
      />
    </svg>
  );
}

const rings = {
  neutral: "stroke-contrast",
  orange: "stroke-market-up",
  lavender: "stroke-market-down",
};

const orbits = {
  large: "size-36 mobile:size-44",
  medium: "size-28",
};

const layer = "absolute inset-0 size-full";

export function Orbit({
  isMoving = false,
  progress = 1,
  tone = "neutral",
  size = "large",
  children,
}: {
  isMoving?: boolean;
  progress?: number;
  tone?: keyof typeof rings;
  size?: keyof typeof orbits;
  children: ReactNode;
}) {
  const drawn = isMoving ? 0 : Math.min(1, Math.max(0, progress));

  return (
    <div className={`relative grid place-items-center ${orbits[size]}`}>
      <svg
        aria-hidden="true"
        viewBox="0 0 176 176"
        fill="none"
        strokeLinecap="round"
        className={`${layer} -rotate-90`}
      >
        <circle
          cx="88"
          cy="88"
          r="84"
          strokeWidth="4"
          className="stroke-hairline"
        />
        <circle
          cx="88"
          cy="88"
          r="84"
          strokeWidth="6"
          pathLength="1"
          strokeDasharray="1 1.1"
          strokeDashoffset={1 - drawn}
          className={`transition-draw duration-sheet ease-out-quint motion-reduce:transition-none ${rings[tone]} ${drawn === 0 ? "opacity-0" : ""}`}
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 176 176"
        fill="none"
        strokeLinecap="round"
        className={`${layer} stroke-hairline motion-safe:animate-drift`}
      >
        <circle
          cx="88"
          cy="88"
          r="70"
          pathLength="48"
          strokeWidth="4"
          strokeDasharray="0 1"
        />
      </svg>
      <span
        className={`${layer} transition-opacity duration-move ease-out-quint motion-reduce:transition-none ${isMoving ? "" : "opacity-0"}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 176 176"
          className={`size-full ${isMoving ? "motion-safe:animate-orbit motion-reduce:animate-breathe" : ""}`}
        >
          <path
            className="fill-market-up"
            d="M88 2a86 86 0 0 1 74.5 129A98 98 0 0 0 88 2Z"
          />
          <path
            className="fill-market-down"
            d="M88 174a86 86 0 0 1-74.5-129A98 98 0 0 0 88 174Z"
          />
        </svg>
      </span>
      {children}
    </div>
  );
}
