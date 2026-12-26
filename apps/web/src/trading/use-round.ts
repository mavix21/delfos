import type { TradeOrder } from "@delfos/account/trade";
import { useCallback, useEffect, useState } from "react";

import { findRound } from "./round";

type Market = TradeOrder["market"];

type Response = Awaited<ReturnType<typeof findRound>>;

export const ROUND_SECONDS = 300n;
const OPENING_WINDOW = 90n;
const SEEK_OFTEN = 5000;
const SEEK_RARELY = 15_000;

export type NextRound =
  | {
      readonly start: bigint;
      readonly end: bigint;
      readonly isOpening: boolean;
    }
  | { readonly error: "LedgerUnavailable" | "market" };

export const seconds = () => BigInt(Math.floor(Date.now() / 1000));

const roundOf = (response: Response | undefined) =>
  response && "round" in response ? response.round : null;

function latest(shown: Response | undefined, found: Response) {
  const previous = roundOf(shown);
  const next = roundOf(found);

  if (!previous || seconds() >= previous.end + OPENING_WINDOW) return found;

  const isWorthShowing = next && (next.market || !previous.market);

  return isWorthShowing ? found : shown;
}

function nextRound(
  response: Response | undefined,
  now: bigint,
): NextRound | undefined {
  if (!response) return undefined;

  if ("error" in response)
    return {
      error:
        response.error === "TradeRejected" ? "market" : "LedgerUnavailable",
    };

  const { market, end } = response.round;
  const current = end - ROUND_SECONDS;
  const canStillOpen = !market && now < current + OPENING_WINDOW;
  const start = canStillOpen ? current : end;

  return { start, end: start + ROUND_SECONDS, isOpening: now >= start };
}

export function useRound() {
  const [now, setNow] = useState(seconds);
  const [response, setResponse] = useState<Response>();
  const [closedEarly, setClosedEarly] = useState<Market | null>(null);
  const [left, setLeft] = useState<Market | null>(null);

  const round = roundOf(response);
  const market = round?.market ?? null;
  const next = nextRound(response, now);

  const isClosed =
    round !== null &&
    market !== null &&
    (closedEarly === market || now >= round.end);

  const hasLeft = market !== null && left === market;
  const isSeeking = market === null || hasLeft;
  const isSeekingOften = !next || "error" in next || next.isOpening;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(seconds()), 1000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isSeeking) return;
    let current = true;
    let timer: number | undefined;

    const seek = () =>
      void findRound()
        .catch(() => ({ error: "LedgerUnavailable" as const }))
        .then((found) => {
          if (!current) return;
          setNow(seconds());
          setResponse((shown) => latest(shown, found));
          timer = window.setTimeout(
            seek,
            isSeekingOften ? SEEK_OFTEN : SEEK_RARELY,
          );
        });

    seek();

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [isSeeking, isSeekingOften]);

  const close = useCallback(() => setClosedEarly(market), [market]);
  const leave = useCallback(() => setLeft(market), [market]);

  return {
    now,
    round,
    market,
    isClosed,
    hasLeft,
    next: isSeeking || isClosed ? next : undefined,
    close,
    leave,
  };
}
