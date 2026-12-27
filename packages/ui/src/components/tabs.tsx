import { Tabs as Root, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import type { ReactNode } from "react";
import { interactive } from "./button";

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
