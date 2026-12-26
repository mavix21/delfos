import type { TradedRound } from "@delfos/account/round";
import {
  Orbit,
  PolarStar,
  SkeletonText,
  Spinner,
} from "@delfos/ui/components/loading";
import { Detail, Moment } from "@delfos/ui/components/stage";
import { Badge } from "@delfos/ui/components/surface";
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

function ResultDial({ result }: { result: Result }) {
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

function Payment({ payout, isPaid }: TradedRound) {
  if (payout === 0n) return dollars(payout);

  return (
    <Badge tone={isPaid ? "gain" : "warm"}>
      {isPaid ? (
        <Check size={16} className="mr-1" />
      ) : (
        <span className="mr-2">
          <Spinner size={14} />
        </span>
      )}
      {isPaid ? m.cash_added() : m.on_way()}
    </Badge>
  );
}

export function RoundResult({ round }: { round: TradedRound }) {
  const { result, payout } = round;

  return (
    <Moment
      visual={<ResultDial result={result} />}
      details={
        <>
          <Detail label={m.result()}>
            <SkeletonText filler={m.canceled()}>
              {result ? resultLabels[result]() : undefined}
            </SkeletonText>
          </Detail>
          <Detail label={m.your_money()}>
            <SkeletonText filler={m.on_way()}>
              {result ? <Payment {...round} /> : undefined}
            </SkeletonText>
          </Detail>
        </>
      }
    >
      <div role="status" className="grid justify-items-center gap-1">
        <p className="text-amount" data-testid="payout">
          <SkeletonText filler="00.00" label={m.checking_result()}>
            {result ? dollars(payout) : undefined}
          </SkeletonText>
        </p>
        <p className="text-button">
          <SkeletonText filler={m.you_won()}>
            {result ? headline(result, payout) : undefined}
          </SkeletonText>
        </p>
      </div>
    </Moment>
  );
}
