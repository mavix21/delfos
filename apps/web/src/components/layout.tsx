import type { ReactNode } from "react";

export function PageSection({
  title,
  toolbar,
  children,
  narrow = false,
}: {
  title: string;
  toolbar?: ReactNode;
  children: ReactNode;
  narrow?: boolean;
}) {
  return (
    <section className="px-4 py-6 mobile:px-8 mobile:py-12">
      <div className="mx-auto grid max-w-page grid-cols-1 gap-4 mobile:gap-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-3 mobile:gap-x-3">
          <h1 className="mr-auto font-display text-title uppercase mobile:text-display">
            {title}
          </h1>
          {toolbar}
        </div>
        {narrow ? <div className="max-w-dialog">{children}</div> : children}
      </div>
    </section>
  );
}

export function EmptyState({
  message,
  children,
}: {
  message: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto grid w-fit justify-items-center gap-4 py-8 text-center">
      <p>{message}</p>
      {children}
    </div>
  );
}
