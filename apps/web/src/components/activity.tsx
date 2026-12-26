import type { ReactNode } from "react";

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
