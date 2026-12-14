import { useEffect, useRef, type ReactNode } from "react";

export function Card({
  children,
  title,
}: {
  children: ReactNode;
  title?: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 rounded-lg bg-surface p-4 transition-colors duration-move ease-out-quint motion-reduce:transition-none mobile:p-6">
      {title && <h2 className="text-subtitle">{title}</h2>}
      {children}
    </div>
  );
}

const tones = {
  neutral: "bg-elevated",
  gain: "bg-gain-fill text-gain-text",
  warm: "bg-market-up-soft",
  cool: "bg-market-down-soft",
  live: "gap-2 bg-on-hero font-mono text-mono font-semibold text-hero-surface before:size-2 before:rounded-full before:bg-market-up",
};

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex w-fit items-center rounded-full px-3 py-1 text-caption font-semibold whitespace-nowrap tabular-nums ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function NumberDisplay({
  value,
  mono = false,
}: {
  value: string;
  mono?: boolean;
}) {
  const lastValue = useRef(value);
  const output = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (lastValue.current === value) return;

    lastValue.current = value;
    output.current?.setAttribute("data-updated", "");
  }, [value]);

  return (
    <span
      className={`inline-grid min-w-8 whitespace-nowrap text-left tabular-nums ${mono ? "font-mono text-mono-large" : ""}`}
    >
      <span
        ref={output}
        key={value}
        className="motion-safe:data-updated:animate-update"
      >
        {value}
      </span>
    </span>
  );
}
