import type { ReactNode } from "react";

export function PageSection({
  title,
  toolbar,
  children,
  heading: Heading = "h1",
  narrow = false,
}: {
  title: string;
  toolbar?: ReactNode;
  children: ReactNode;
  heading?: "h1" | "h2";
  narrow?: boolean;
}) {
  return (
    <section className="px-4 py-6 mobile:px-8 mobile:py-8">
      <div className="mx-auto grid max-w-page grid-cols-1 gap-4 mobile:gap-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-3 mobile:gap-x-3">
          <Heading className="mr-auto text-subtitle compact:text-headline mobile:text-title">
            {title}
          </Heading>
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
