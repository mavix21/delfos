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
  status?: ReactNode;
}) {
  return (
    <span className="flex w-full items-center gap-3 py-2 text-button tabular-nums">
      {icon}
      <span>
        {title}
        <span className="block text-small text-secondary">{subtitle}</span>
      </span>
      <span className="ml-auto grid justify-items-end gap-1">
        {amount}
        {status}
      </span>
    </span>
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
