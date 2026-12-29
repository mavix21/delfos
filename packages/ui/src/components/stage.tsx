import type { ReactNode } from "react";

type Content = { children: ReactNode };

export function Stage({ children }: Content) {
  return <div className="grid grid-cols-1">{children}</div>;
}

export function Layer({
  isShown,
  children,
}: Content & {
  isShown: boolean;
}) {
  return (
    <div
      inert={!isShown}
      className="col-start-1 row-start-1 grid min-w-0 grid-cols-1 transition-fade duration-move ease-out-quint inert:invisible inert:opacity-0 inert:duration-quick motion-reduce:transition-none"
    >
      {children}
    </div>
  );
}

export function Moment({
  visual,
  children,
  details,
}: Content & { visual: ReactNode; details?: ReactNode }) {
  return (
    <div className="grid h-full content-start gap-5 pt-2 nav:content-center nav:pt-0 tabular-nums transition-opacity duration-move ease-out-quint starting:opacity-0 motion-reduce:transition-none">
      <div className="grid justify-items-center gap-3 text-center">
        {visual}
        {children}
      </div>
      {details && (
        <dl className="grid min-h-39 content-start gap-2 border-t border-dashed border-hairline pt-4">
          {details}
        </dl>
      )}
    </div>
  );
}

export function Detail({ label, children }: Content & { label: string }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2">
      <dt className="text-secondary">{label}</dt>
      <dd className="flex grow justify-end text-right">{children}</dd>
    </div>
  );
}

export function Step({
  visual,
  title,
  children,
  details,
  note,
  actions,
}: {
  visual: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  details?: ReactNode;
  note?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 tabular-nums">
      <div className="grid min-h-88 content-start gap-5 pt-2 transition-opacity duration-move ease-out-quint starting:opacity-0 motion-reduce:transition-none">
        <div className="grid justify-items-center gap-3 text-center">
          {visual}
          <div className="grid gap-1">
            {title}
            {children && (
              <p className="text-balance text-secondary">{children}</p>
            )}
          </div>
        </div>
        {details && (
          <dl className="grid content-start gap-2 border-t border-dashed border-hairline pt-4">
            {details}
          </dl>
        )}
      </div>
      <p
        role="status"
        className="flex min-h-10 items-center justify-center text-center text-caption"
      >
        {note}
      </p>
      <div className="grid min-h-27 grid-cols-1 content-start gap-1">
        {actions}
      </div>
    </div>
  );
}
