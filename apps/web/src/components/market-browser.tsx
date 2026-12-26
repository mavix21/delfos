import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Button } from "@delfos/ui/components/button";
import { Segments } from "@delfos/ui/components/segments";
import { LayoutGrid, List, Search, X } from "lucide-react";
import { m } from "../paraglide/messages.js";
import type { ReactNode } from "react";

export function MarketGrid({
  list,
  children,
}: {
  list: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id="market-grid"
      className={
        list
          ? "divide-y divide-hairline"
          : "grid grid-cols-1 gap-3 mobile:grid-cols-2 mobile:gap-6 wide:grid-cols-3"
      }
    >
      {children}
    </div>
  );
}

export function MarketToolbar({
  filters,
  search,
  toggleSearch,
  layout,
  setLayout,
}: {
  filters: ReactNode;
  search: boolean;
  toggleSearch: () => void;
  layout: string;
  setLayout: (value: string) => void;
}) {
  return (
    <>
      <div className="max-nav:order-last max-nav:w-full">{filters}</div>
      <Button
        size="icon"
        tone="ghost"
        aria-label={m.search()}
        aria-expanded={search}
        onClick={toggleSearch}
      >
        {search ? <X /> : <Search />}
      </Button>
      <Segments
        variant="layout"
        label={m.layout()}
        options={[
          {
            value: "cards",
            label: (
              <>
                <LayoutGrid size={20} />
                <VisuallyHidden>{m.cards()}</VisuallyHidden>
              </>
            ),
          },
          {
            value: "list",
            label: (
              <>
                <List size={20} />
                <VisuallyHidden>{m.list()}</VisuallyHidden>
              </>
            ),
          },
        ]}
        value={layout}
        onChange={setLayout}
      />
    </>
  );
}
