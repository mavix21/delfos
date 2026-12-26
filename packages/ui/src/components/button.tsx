import { Button as Action } from "@ui-sdk/react/button";
import type { ComponentProps, ReactNode } from "react";
import { Spinner } from "./loading";

export const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current";

export const interactive = `${focus} cursor-pointer touch-manipulation no-underline transition-control duration-quick ease-out-expo hover:no-underline motion-safe:enabled:not-focus-visible:active:scale-97 active:duration-press active:ease-out-quad data-disabled:pointer-events-none data-disabled:opacity-70 disabled:cursor-not-allowed motion-reduce:transition-none`;

const tones = {
  contrast:
    "bg-contrast text-on-contrast hover:bg-contrast/85 focus-visible:outline-contrast",
  neutral: "bg-elevated text-primary hover:bg-hairline",
  orange:
    "bg-market-up text-on-color focus-visible:outline-contrast hover:brightness-110 active:brightness-95",
  lavender:
    "bg-market-down text-on-color focus-visible:outline-contrast hover:brightness-105 active:brightness-95",
  peach:
    "bg-market-up-soft text-primary hover:bg-market-up hover:text-on-color",
  iris: "bg-market-down-soft text-primary hover:bg-market-down hover:text-on-color",
  outline: "text-primary inset-ring inset-ring-hairline hover:bg-elevated",
  ghost: "text-primary hover:bg-elevated",
  plain: "text-inherit hover:opacity-75",
};

const sizes = {
  default: "min-h-12 rounded-full px-4 text-button",
  small: "min-h-11 rounded-full px-3 text-caption font-semibold",
  icon: "size-11 shrink-0 rounded-full",
  avatar: "size-11 shrink-0 rounded-full text-button",
  block: "h-11 w-full rounded-full px-2 text-button",
  choice: "h-12 rounded-md px-3 text-button mobile:h-14 mobile:px-4",
  compact: "h-11 rounded-full px-4 text-button",
  text: "min-h-11 rounded-sm text-left",
  row: "min-h-14 w-full rounded-md text-left",
};

export function Button({
  tone = "contrast",
  size = "default",
  className = "",
  children,
  ...props
}: Omit<ComponentProps<typeof Action>, "children"> & {
  children: ReactNode;
  tone?: keyof typeof tones;
  size?: keyof typeof sizes;
}) {
  return (
    <Action
      {...props}
      className={`group/press relative inline-flex items-center justify-center tabular-nums data-pending:cursor-progress ${interactive} ${tones[tone]} ${sizes[size]} ${className}`}
    >
      <span className="flex w-full items-center justify-center gap-2 transition-opacity duration-quick ease-out-expo group-data-pending/press:opacity-0 motion-reduce:transition-none">
        {children}
      </span>
      <span className="pointer-events-none absolute transition-fade duration-quick ease-out-expo group-not-data-pending/press:invisible group-not-data-pending/press:opacity-0 motion-reduce:transition-none">
        <Spinner size={20} />
      </span>
    </Action>
  );
}
