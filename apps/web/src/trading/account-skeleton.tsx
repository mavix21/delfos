import type { TradeOrder } from "@delfos/account/trade";
import { SkeletonBlock, SkeletonText } from "@delfos/ui/components/loading";

import { m } from "../paraglide/messages.js";

export function CashSkeleton() {
  return (
    <dl className="flex h-11 items-center">
      <div>
        <dt>{m.cash()}</dt>
        <dd className="text-subtitle">
          <SkeletonText filler="00.00" label={m.reading_cash()} />
        </dd>
      </div>
    </dl>
  );
}

function PillSkeleton({ label }: { label: string }) {
  return (
    <span
      aria-hidden="true"
      className="relative grid min-h-11 grow place-items-center px-3 text-caption font-semibold"
    >
      <span className="invisible">{label}</span>
      <span className="absolute inset-0">
        <SkeletonBlock className="h-full rounded-full" />
      </span>
    </span>
  );
}

export function AccountSkeleton({
  account,
}: {
  account: TradeOrder["market"] | null | undefined;
}) {
  if (account) return <CashSkeleton />;

  return (
    <>
      <div className="flex h-11 items-center">
        <SkeletonBlock className="h-3 w-56 rounded-sm" />
      </div>
      {account === null && (
        <div className="flex flex-wrap gap-2">
          <PillSkeleton label={m.try_test_money()} />
          <PillSkeleton label={m.sign_in()} />
        </div>
      )}
    </>
  );
}
