import {
  Timeline as Root,
  TimelineConnector,
  TimelineDescription,
  TimelineItem,
  TimelineMarker,
  TimelineTime,
  TimelineTitle,
  type TimelineStatus,
} from "@ui-sdk/react/timeline";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { focus } from "./button";

export type { TimelineStatus };

export function Timeline({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Root aria-label={label} className="grid">
      {children}
    </Root>
  );
}

export function Step({
  icon,
  title,
  time,
  moment,
  status,
  children,
}: {
  icon: ReactNode;
  title: string;
  time?: string | undefined;
  moment?: string | undefined;
  status: TimelineStatus;
  children: ReactNode;
}) {
  return (
    <TimelineItem
      status={status}
      className={`${focus} group/step relative grid grid-cols-step gap-x-4 rounded-sm pb-6 last:pb-0`}
    >
      <TimelineMarker className="z-10 col-start-1 row-span-2 row-start-1 grid size-11 place-items-center rounded-full data-complete:bg-contrast data-complete:text-on-contrast data-current:bg-market-up data-current:text-on-color data-upcoming:bg-elevated data-upcoming:text-secondary">
        {status === "complete" ? <Check size={20} /> : icon}
      </TimelineMarker>
      <TimelineConnector className="absolute top-11 bottom-0 left-5.5 w-0.5 -translate-x-1/2 bg-hairline group-last/step:hidden data-complete:bg-contrast" />
      <div className="col-start-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <TimelineTitle className="text-button">{title}</TimelineTitle>
        {time && (
          <TimelineTime
            dateTime={moment}
            className="text-caption text-secondary tabular-nums"
          >
            {time}
          </TimelineTime>
        )}
      </div>
      <TimelineDescription className="col-start-2 text-caption text-pretty text-secondary">
        {children}
      </TimelineDescription>
    </TimelineItem>
  );
}
