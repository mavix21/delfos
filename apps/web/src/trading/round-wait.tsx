import type { TradedRound } from "@delfos/account/round";
import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Orbit, PolarStar } from "@delfos/ui/components/loading";
import { Moment } from "@delfos/ui/components/stage";

import { m } from "../paraglide/messages.js";
import { failures } from "./failures";
import { LastRound } from "./last-round";
import { type NextRound, ROUND_SECONDS } from "./use-round";

export function countdown(seconds: bigint) {
  return [seconds / 60n, seconds % 60n]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function Dial({
  next,
  now,
  size,
  tone,
}: {
  next: NextRound;
  now: bigint;
  size?: "medium" | "large";
  tone?: "hero";
}) {
  if ("error" in next || next.isOpening)
    return (
      <Orbit isMoving size={size ?? "large"}>
        <PolarStar />
      </Orbit>
    );

  const left = next.start - now;

  return (
    <Orbit
      size={size ?? "large"}
      tone="orange"
      progress={1 - Number(left) / Number(ROUND_SECONDS)}
    >
      <div className="grid w-full gap-1 text-center tabular-nums">
        <p
          className={
            tone === "hero"
              ? "text-caption text-print-silver"
              : "text-caption text-secondary"
          }
        >
          {m.next_round_in()}
        </p>
        <p
          role="timer"
          className={
            size === "medium"
              ? "text-headline"
              : "text-headline mobile:text-amount"
          }
        >
          {countdown(left)}
        </p>
      </div>
    </Orbit>
  );
}

function Status({ next }: { next: NextRound }) {
  if ("error" in next)
    return (
      <>
        {failures[next.error]()}
        <VisuallyHidden>{m.trying_again()}</VisuallyHidden>
      </>
    );

  return next.isOpening ? m.opening_time() : null;
}

export function RoundWait({
  next,
  now,
  lastRound,
}: {
  next: NextRound;
  now: bigint;
  lastRound: TradedRound | null | undefined;
}) {
  return (
    <Moment visual={<Dial next={next} now={now} />}>
      <p
        role="status"
        className="mt-2 min-h-6 w-full text-subtitle text-balance max-compact:min-h-12"
      >
        <Status next={next} />
      </p>
      <p
        role="status"
        data-testid="note"
        className="min-h-9 w-full text-caption text-balance text-secondary"
      >
        {lastRound && <LastRound round={lastRound} />}
      </p>
    </Moment>
  );
}
