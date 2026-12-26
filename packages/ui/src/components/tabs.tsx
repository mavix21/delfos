import {
  Tabs as Root,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";
import type { ComponentProps, ReactNode } from "react";
import { interactive } from "./button";

export function Tabs(props: ComponentProps<typeof Root>) {
  return <Root {...props} />;
}

export function TabList({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <TabsList
      aria-label={label}
      className="group relative flex h-full items-center gap-6 max-nav:fixed max-nav:inset-x-0 max-nav:bottom-0 max-nav:z-20 max-nav:h-navigation max-nav:gap-0 max-nav:border-t max-nav:border-hairline max-nav:bg-canvas max-nav:pb-safe wide:gap-12"
    >
      {children}
      <TabsIndicator className="pointer-events-none absolute bottom-1 left-0 h-1 w-16 tab-position rounded-full bg-market-up transition-transform duration-move ease-in-out-cubic group-has-focus-visible:transition-none not-data-visible:hidden motion-reduce:transition-none max-nav:top-0 max-nav:w-10" />
    </TabsList>
  );
}

export function Tab({
  value,
  icon,
  children,
  dot = false,
}: {
  value: string;
  icon: ReactNode;
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <TabsTab
      value={value}
      className={`${interactive} flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-sm text-small whitespace-nowrap text-secondary keyboard-tabs:transition-none hover:text-primary data-selected:text-primary nav:flex-none nav:flex-row nav:gap-2 nav:text-button`}
    >
      <span className="nav:hidden" aria-hidden="true">
        {icon}
      </span>
      {dot && (
        <span
          className="hidden size-2 rounded-full bg-market-up nav:block"
          aria-hidden="true"
        />
      )}
      {children}
    </TabsTab>
  );
}

export function TabPanel({
  value,
  keepMounted = false,
  children,
}: {
  value: string;
  keepMounted?: boolean;
  children: ReactNode;
}) {
  return (
    <TabsPanel
      keepMounted={keepMounted}
      className="col-start-1 row-start-1 min-w-0 keyboard-tabs:transition-none transition-opacity duration-move ease-out-quint entering:opacity-0 data-ending-style:pointer-events-none data-ending-style:duration-press motion-reduce:transition-none"
      value={value}
    >
      {children}
    </TabsPanel>
  );
}

export function InlineTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  children,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
}) {
  return (
    <Root
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <TabsList aria-label={label} className="flex border-b border-hairline">
        {options.map((option) => (
          <TabsTab
            key={option.value}
            value={option.value}
            className={`${interactive} -mb-px flex min-h-12 flex-1 items-center justify-center border-b-2 border-transparent text-button text-secondary hover:text-primary data-selected:border-primary data-selected:text-primary`}
          >
            {option.label}
          </TabsTab>
        ))}
      </TabsList>
      {options.map((option) => (
        <TabsPanel key={option.value} value={option.value}>
          {option.value === value && (
            <div className="grid grid-cols-1 gap-4 pt-4">{children}</div>
          )}
        </TabsPanel>
      ))}
    </Root>
  );
}
