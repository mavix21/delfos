import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import type { ReactNode } from "react";
import { interactive } from "./button";

const tracks = {
  pill: "bg-elevated p-1",
  layout: "bg-elevated p-1",
  filters: "flex-wrap gap-1 compact:gap-2",
  choice: "gap-2",
};

const items = {
  pill: "min-h-11 flex-1 rounded-full px-3 hover:bg-hairline/40 data-checked:text-on-contrast data-checked:hover:bg-transparent",
  layout:
    "size-11 rounded-full text-secondary hover:text-primary data-checked:text-on-contrast",
  filters:
    "min-h-11 min-w-11 rounded-full px-2 compact:px-4 inset-ring inset-ring-hairline hover:bg-elevated data-checked:bg-contrast data-checked:text-on-contrast data-checked:inset-ring-contrast",
  choice:
    "h-12 flex-1 gap-1 rounded-md bg-elevated px-3 hover:brightness-95 data-checked:text-on-color first-of-type:data-checked:bg-market-up last-of-type:data-checked:bg-market-down",
};

export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
  variant = "pill",
}: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  variant?: keyof typeof tracks;
}) {
  return (
    <SegmentedControl
      className={`relative isolate flex group rounded-full text-caption font-semibold tabular-nums mobile:text-button ${tracks[variant]}`}
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      {(variant === "pill" || variant === "layout") && (
        <SegmentedControlIndicator className="pointer-events-none absolute top-0 left-0 -z-10 segment-position rounded-full bg-contrast transition-transform duration-move ease-in-out-cubic group-has-focus-visible:transition-none not-data-visible:hidden motion-reduce:transition-none" />
      )}
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className={`${interactive} flex items-center justify-center whitespace-nowrap focus-visible:outline-contrast ${items[variant]}`}
        >
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}
