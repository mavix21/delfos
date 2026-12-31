import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { interactive } from "./button";

export function RecordList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-hairline">{children}</ul>;
}

export function RecordLink({
  icon,
  href,
  detail,
  children,
}: {
  icon: ReactNode;
  href: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <li>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className={`${interactive} flex min-h-14 items-center gap-3 rounded-sm text-button hover:opacity-75`}
      >
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-elevated"
        >
          {icon}
        </span>
        <span className="min-w-0 grow">{children}</span>
        {detail && (
          <span className="shrink-0 font-mono text-mono-small text-secondary">
            {detail}
          </span>
        )}
        <ArrowUpRight
          size={18}
          aria-hidden="true"
          className="shrink-0 text-secondary"
        />
      </a>
    </li>
  );
}
