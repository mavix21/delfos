import type { ReactNode } from "react";

export function MarketGrid({
  list,
  children,
}: {
  list: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id="market-grid"
      className={
        list
          ? "divide-y divide-hairline"
          : "grid grid-cols-1 gap-3 mobile:grid-cols-2 mobile:gap-6 wide:grid-cols-3"
      }
    >
      {children}
    </div>
  );
}

export function MarketToolbar({
  filters,
  children,
}: {
  filters: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <div className="max-nav:order-last max-nav:w-full">{filters}</div>
      {children}
    </>
  );
}
