import type { Direction } from "@delfos/account/anchor";
import { Button } from "@delfos/ui/components/button";
import { Orbit, SkeletonText } from "@delfos/ui/components/loading";
import { Detail, Step } from "@delfos/ui/components/stage";
import { Fingerprint, Landmark } from "lucide-react";
import { useEffect, useState } from "react";

import { m } from "../paraglide/messages.js";
import { dollars } from "../trading/amounts";
import { problems } from "./problems";
import type { Transfer } from "./use-transfer";

const headings = { deposit: m.deposit_start, withdraw: m.withdraw_start };

type Limits = { least: number; most: number };

function useLimits(direction: Direction) {
  const [limits, setLimits] = useState<Limits>();

  useEffect(() => {
    let current = true;

    void import("./transfer")
      .then(({ limitsOf }) => limitsOf(direction))
      .then((read) => {
        if (current && "least" in read) setLimits(read);
      });

    return () => {
      current = false;
    };
  }, [direction]);

  return limits;
}

export function StartStep({
  direction,
  transfer,
  cash,
}: {
  direction: Direction;
  transfer: Transfer;
  cash: bigint | undefined;
}) {
  const { begin, failure } = transfer;
  const limits = useLimits(direction);
  const withdraws = direction === "withdraw";
  const isEmpty = withdraws && cash === 0n;

  return (
    <Step
      visual={
        <Orbit size="medium" tone={withdraws ? "lavender" : "orange"}>
          <Landmark size={40} aria-hidden="true" />
        </Orbit>
      }
      title={<p className="text-subtitle">{headings[direction]()}</p>}
      details={
        <>
          {withdraws && (
            <Detail label={m.available()}>
              <SkeletonText filler="$00.00">
                {cash === undefined ? undefined : dollars(cash)}
              </SkeletonText>
            </Detail>
          )}
          <Detail label={m.each_time()}>
            <SkeletonText filler={m.amount_range({ least: "1", most: "10" })}>
              {limits &&
                m.amount_range({
                  least: String(limits.least),
                  most: String(limits.most),
                })}
            </SkeletonText>
          </Detail>
        </>
      }
      note={
        isEmpty
          ? m.no_cash()
          : failure
            ? problems[failure]()
            : m.test_disclaimer()
      }
      actions={
        <Button
          tone="orange"
          className="min-h-14"
          disabled={isEmpty || (withdraws && cash === undefined)}
          pendingAnnouncement={m.waiting_device()}
          onClick={() => begin(direction)}
        >
          <Fingerprint className="max-compact:hidden" />
          {m.continue()}
        </Button>
      }
    >
      {null}
    </Step>
  );
}
