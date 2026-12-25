import type { TradedRound } from "@delfos/account/round";

import bitcoin from "../assets/bitcoin.svg";
import { m } from "../paraglide/messages.js";
import { failures } from "./failures";
import { lastRoundLabel } from "./round-result";
import type { NextRound } from "./use-round";

export function countdown(seconds: bigint) {
  return [seconds / 60n, seconds % 60n]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function Status({ next, now }: { next: NextRound; now: bigint }) {
  if ("error" in next)
    return (
      <div role="status" className="grid gap-1">
        <p className="text-button">{failures[next.error]()}</p>
        <p className="text-caption text-secondary">{m.trying_again()}</p>
      </div>
    );

  if (next.isOpening)
    return (
      <div role="status" className="grid gap-1">
        <p className="text-headline">{m.round_opening()}</p>
        <p className="text-caption text-secondary">{m.opening_time()}</p>
      </div>
    );

  return (
    <div className="grid gap-1">
      <p className="text-caption text-secondary">{m.next_round_in()}</p>
      <p role="timer" className="text-amount">
        {countdown(next.start - now)}
      </p>
    </div>
  );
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
    <div className="col-start-1 row-start-1 grid content-center justify-items-center gap-3 text-center tabular-nums">
      <img src={bitcoin} width="36" height="36" alt="" />
      <div className="grid min-h-18 content-center">
        <Status next={next} now={now} />
      </div>
      <p
        role="status"
        data-testid="note"
        className="min-h-9 max-w-xs text-caption text-balance text-secondary"
      >
        {lastRound && lastRoundLabel(lastRound)}
      </p>
    </div>
  );
}
