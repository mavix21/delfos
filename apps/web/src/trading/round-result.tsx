import type { TradedRound } from "@delfos/account/round";
import {
  Orbit,
  PolarStar,
  SkeletonText,
  Spinner,
} from "@delfos/ui/components/loading";
import { Moment } from "@delfos/ui/components/stage";

import { Check } from "lucide-react";

import { m } from "../paraglide/messages.js";
import { dollars } from "./amounts";
import { OutcomeMark, outcomeTones } from "./outcome-mark";

export const resultLabels = {
  Yes: m.yes,
  No: m.no,
  Void: m.canceled,
};

type Result = TradedRound["result"];

function headline(result: NonNullable<Result>, payout: bigint) {
  if (result === "Void") return m.money_back();

  return payout > 0n ? m.you_won() : m.not_won();
}

export function ResultDial({ result }: { result: Result }) {
  if (result === null || result === "Void")
    return (
      <Orbit size="medium" isMoving={result === null}>
        <PolarStar />
      </Orbit>
    );

  return (
    <Orbit size="medium" tone={outcomeTones[result]}>
      <OutcomeMark outcome={result} />
    </Orbit>
  );
}

export function RoundResult({ round }: { round: TradedRound }) {
  const { result, payout, isPaid } = round;

  return (
    <Moment visual={<ResultDial result={result} />}>
      <div role="status" className="grid w-full justify-items-center gap-1">
        <p className="w-full text-amount" data-testid="payout">
          <SkeletonText filler="00.00" label={m.checking_result()}>
            {result ? dollars(payout) : undefined}
          </SkeletonText>
        </p>
        <p className="w-full text-button">
          <SkeletonText filler={m.you_won()}>
            {result ? headline(result, payout) : undefined}
          </SkeletonText>
        </p>
        <div className="flex min-h-11 w-full items-center justify-center text-caption text-secondary">
          {!result ? (
            <SkeletonText filler={m.on_way()} />
          ) : (
            payout > 0n &&
            (isPaid ? (
              <span key="paid" className="flex items-center gap-2">
                <Check size={16} />
                {m.cash_added()}
              </span>
            ) : (
              <span key="pending" className="flex items-center gap-2">
                <Spinner size={14} />
                <SkeletonText label={m.on_way()} filler={m.on_way()} />
              </span>
            ))
          )}
        </div>
      </div>
    </Moment>
  );
}
