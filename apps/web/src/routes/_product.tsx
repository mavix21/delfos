import { Page } from "@delfos/ui/components/layout";
import { NavigationLink } from "@delfos/ui/components/navigation";
import { Badge } from "@delfos/ui/components/surface";
import {
  createFileRoute,
  Link,
  Outlet,
  useLocation,
} from "@tanstack/react-router";
import { Activity, LayoutGrid, Wallet } from "lucide-react";

import { AppShell } from "../components/app-shell";
import { m } from "../paraglide/messages.js";
import { ProductProvider } from "../product";

export const Route = createFileRoute("/_product")({
  head: () => ({
    links: [{ rel: "expect", href: "#content", blocking: "render" }],
  }),
  component: Product,
});

function Links({ pathname }: { pathname: string }) {
  const isLive = pathname === "/";
  const isPortfolio = pathname === "/portfolio";

  return (
    <>
      <NavigationLink
        link={<Link to="/markets" />}
        icon={<LayoutGrid />}
        isCurrent={!isLive && !isPortfolio}
      >
        {m.markets()}
      </NavigationLink>
      <NavigationLink
        dot
        link={<Link to="/" />}
        icon={<Activity />}
        isCurrent={isLive}
      >
        {m.live()}
      </NavigationLink>
      <NavigationLink
        link={<Link to="/portfolio" />}
        icon={<Wallet />}
        isCurrent={isPortfolio}
      >
        {m.portfolio()}
      </NavigationLink>
    </>
  );
}

function Product() {
  const pathname = useLocation({ select: (location) => location.pathname });

  return (
    <ProductProvider>
      <AppShell
        label={m.sections()}
        links={<Links pathname={pathname} />}
        balance={<Badge tone="warm">{m.test_money()}</Badge>}
      >
        <Page key={pathname}>
          <Outlet />
        </Page>
      </AppShell>
    </ProductProvider>
  );
}
