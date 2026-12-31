import { Button } from "@delfos/ui/components/button";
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
  const isStellar = pathname === "/stellar";

  return (
    <>
      <NavigationLink
        link={<Link to="/markets" />}
        icon={<LayoutGrid />}
        isCurrent={!isLive && !isPortfolio && !isStellar}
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

function Footer() {
  return (
    <footer className="px-4 pb-4 mobile:px-8">
      <div className="mx-auto max-w-page">
        <Button
          tone="plain"
          size="text"
          className="text-caption text-secondary"
          render={<Link to="/stellar" />}
        >
          {m.on_stellar()}
        </Button>
      </div>
    </footer>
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
        footer={pathname !== "/stellar" && <Footer />}
      >
        <Page key={pathname}>
          <Outlet />
        </Page>
      </AppShell>
    </ProductProvider>
  );
}
