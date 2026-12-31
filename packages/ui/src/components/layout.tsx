import type { ReactNode } from "react";

type Content = { children: ReactNode };

export function Page({ children }: Content) {
  return <div className="min-w-0">{children}</div>;
}

export function Columns({ children }: Content) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 nav:grid-cols-2">
      {children}
    </div>
  );
}

export function Stack({
  children,
  spacious = false,
}: Content & { spacious?: boolean }) {
  return (
    <div
      className={spacious ? "grid grid-cols-1 gap-6" : "grid grid-cols-1 gap-4"}
    >
      {children}
    </div>
  );
}

export function Row({
  children,
  spread = false,
}: Content & { spread?: boolean }) {
  return (
    <div
      className={
        spread
          ? "flex flex-wrap items-center justify-between gap-2"
          : "flex flex-wrap items-center gap-2"
      }
    >
      {children}
    </div>
  );
}

export function VisuallyHidden({ children }: Content) {
  return <span className="sr-only">{children}</span>;
}

export function PageTitle({ children }: Content) {
  return (
    <h1 className="mr-auto font-display text-subtitle tracking-normal compact:text-headline mobile:text-title mobile:font-bold">
      {children}
    </h1>
  );
}

export function SectionTitle({ children }: Content) {
  return (
    <h2 className="mt-4 font-display text-title font-bold uppercase">
      {children}
    </h2>
  );
}

export function Caption({ children }: Content) {
  return <p className="text-caption text-secondary">{children}</p>;
}
