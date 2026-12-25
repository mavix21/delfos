import type { TradedRound } from "@delfos/account/round";
import type { TradeOrder } from "@delfos/account/trade";
import { useCallback, useEffect, useState } from "react";

import type { Settled } from "./settlement";

type Contract = TradeOrder["market"];

const READ_AGAIN = 10_000;

function useReadUntil<A>(
  read: () => Promise<A> | null,
  isFinal: (value: A) => boolean,
) {
  const [latest, setLatest] = useState<{ read: typeof read; value: A }>();

  useEffect(() => {
    let current = true;
    let isFound = false;
    let timer: number | undefined;

    const readAgain = () => {
      if (current) timer = window.setTimeout(attempt, READ_AGAIN);
    };

    const attempt = () =>
      void read()?.then((value) => {
        if (!current) return;

        if (value === null && isFound) return readAgain();

        isFound = value !== null;
        setLatest({ read, value });

        if (!isFinal(value)) readAgain();
      }, readAgain);

    attempt();

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [read, isFinal]);

  return latest?.read === read ? latest.value : undefined;
}

const isResolved = (result: TradedRound["result"]) => result !== null;

const isOver = (round: TradedRound | null) =>
  round === null ||
  (round.result !== null && (round.isPaid || round.payout === 0n));

export function useResult(closed: Contract | null) {
  const read = useCallback(
    () =>
      closed && import("./result").then(({ readResult }) => readResult(closed)),
    [closed],
  );

  return useReadUntil(read, isResolved);
}

export function useLastRound(
  account: Contract | null | undefined,
  open: Contract | null,
  settled: Settled | undefined,
) {
  const read = useCallback(
    () =>
      account
        ? import("./result").then(({ readLastRound }) =>
            readLastRound(account, open, settled),
          )
        : null,
    [account, open, settled],
  );

  return useReadUntil(read, isOver);
}
