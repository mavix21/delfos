import type { ReactNode } from "react";
import { ArrowDownToLine } from "lucide-react";

export function WithdrawalIcon() {
  return (
    <ArrowDownToLine className="size-9 rounded-full bg-market-down p-2 text-on-color" />
  );
}

export function Activity({
  icon,
  title,
  subtitle,
  amount,
  status,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  amount: string;
  status: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-hairline pt-4 text-button tabular-nums">
      {icon}
      <div>
        {title}
        <p className="text-small text-secondary">{subtitle}</p>
      </div>
      <div className="ml-auto grid justify-items-end gap-1">
        {amount}
        {status}
      </div>
    </div>
  );
}

export function Balance({
  amount,
  children,
}: {
  amount: string;
  children: ReactNode;
}) {
  return (
    <>
      <p className="text-amount tabular-nums">{amount}</p>
      <div className="grid gap-2 compact:grid-cols-2">{children}</div>
    </>
  );
}
