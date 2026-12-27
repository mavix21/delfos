import { Button } from "@delfos/ui/components/button";
import { Page, VisuallyHidden } from "@delfos/ui/components/layout";
import { NavigationLink } from "@delfos/ui/components/navigation";
import { Sheet } from "@delfos/ui/components/overlays";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { Activity, LayoutGrid, Palette, Wallet } from "lucide-react";

import { AppShell } from "../components/app-shell";
import { CashPanel } from "../components/panels";
import { m } from "../paraglide/messages.js";

function Links({ pathname }: { pathname: string }) {
  return (
    <>
      <NavigationLink
        link={<Link to="/preview" activeOptions={{ exact: true }} />}
        icon={<LayoutGrid />}
        isCurrent={pathname === "/preview"}
      >
        {m.markets()}
      </NavigationLink>
      <NavigationLink
        dot
        link={<Link to="/preview/live" />}
        icon={<Activity />}
        isCurrent={pathname === "/preview/live"}
      >
        {m.live()}
      </NavigationLink>
      <NavigationLink
        link={<Link to="/preview/portfolio" />}
        icon={<Wallet />}
        isCurrent={pathname === "/preview/portfolio"}
      >
        {m.portfolio()}
      </NavigationLink>
      <NavigationLink
        link={<Link to="/preview/styles" />}
        icon={<Palette />}
        isCurrent={pathname === "/preview/styles"}
      >
        {m.styles()}
      </NavigationLink>
    </>
  );
}

export function Preview() {
  const pathname = useLocation({ select: (location) => location.pathname });

  return (
    <AppShell
      label={m.navigation()}
      links={<Links pathname={pathname} />}
      balance={
        <>
          <span className="hidden border-l border-hairline py-1 pr-2 pl-8 text-subtitle tabular-nums desktop:block">
            $248.50
          </span>
          <Sheet
            closeLabel={m.close()}
            title={m.add_cash()}
            trigger={
              <Button size="compact" className="max-compact:px-2">
                <span className="hidden desktop:inline">{m.add_cash()}</span>
                <span className="desktop:hidden">
                  <VisuallyHidden>{m.add_cash()} · </VisuallyHidden>$248.50
                </span>
              </Button>
            }
          >
            <CashPanel />
          </Sheet>
        </>
      }
      footer={
        <footer
          id="preview-end"
          className="mx-auto max-w-page px-4 pb-6 text-caption text-secondary mobile:px-8"
        >
          {m.sample()}
        </footer>
      }
    >
      <Page key={pathname}>
        <Outlet />
      </Page>
    </AppShell>
  );
}
