import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Button } from "@delfos/ui/components/button";
import { Sheet, Tooltip } from "@delfos/ui/components/overlays";
import { Segments } from "@delfos/ui/components/segments";
import { Tabs, TabList, Tab } from "@delfos/ui/components/tabs";
import { Activity, LayoutGrid, Moon, Palette, Sun, Wallet } from "lucide-react";
import { m } from "../paraglide/messages.js";
import { getLocale, setLocale } from "../paraglide/runtime.js";
import { CashPanel } from "./panels";
import type { ReactNode } from "react";

export type Theme = "light" | "dark";

type Preferences = { theme: Theme; changeTheme: (theme: Theme) => void };

function Account({ theme, changeTheme }: Preferences) {
  const dark = theme === "dark";
  const label = dark ? m.light() : m.dark();

  return (
    <div className="ml-auto flex items-center gap-1 compact:gap-2 desktop:gap-4">
      <Tooltip label={label}>
        <Button
          tone="ghost"
          size="icon"
          aria-label={label}
          onClick={() => changeTheme(dark ? "light" : "dark")}
        >
          {dark ? <Sun size={24} /> : <Moon size={24} />}
        </Button>
      </Tooltip>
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
      <Sheet
        closeLabel={m.close()}
        title={m.preferences()}
        trigger={
          <Button tone="lavender" size="avatar" aria-label={m.preferences()}>
            M
          </Button>
        }
      >
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
            <span>{m.language()}</span>
            <Segments
              label={m.language()}
              value={getLocale()}
              onChange={(locale) => void setLocale(locale)}
              options={[
                { value: "en", label: "English" },
                { value: "es", label: "Español" },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
            <span>{m.appearance()}</span>
            <Segments
              label={m.appearance()}
              value={theme}
              onChange={changeTheme}
              options={[
                { value: "light", label: m.light() },
                { value: "dark", label: m.dark() },
              ]}
            />
          </div>
        </div>
      </Sheet>
    </div>
  );
}

export function AppShell({
  children,
  ...props
}: Preferences & { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas font-body text-body text-primary antialiased transition-colors duration-move ease-out-quint motion-reduce:transition-none max-nav:pb-navigation">
      <Tabs defaultValue="markets" onValueChange={() => window.scrollTo(0, 0)}>
        <header className="px-4 mobile:px-8">
          <div className="mx-auto flex h-20 max-w-page items-center justify-between gap-1 nav:h-22 nav:gap-8 desktop:gap-24">
            <img
              className="w-20 compact:w-32 dark:brightness-0 dark:invert nav:w-36"
              src="/logo.svg"
              alt="Delfos"
              width="150"
              height="37"
            />
            <div className="h-11">
              <TabList label={m.navigation()}>
                <Tab value="markets" icon={<LayoutGrid />}>
                  {m.markets()}
                </Tab>
                <Tab value="live" dot icon={<Activity />}>
                  {m.live()}
                </Tab>
                <Tab value="portfolio" icon={<Wallet />}>
                  {m.portfolio()}
                </Tab>
                <Tab value="styles" icon={<Palette />}>
                  {m.styles()}
                </Tab>
              </TabList>
            </div>
            <Account {...props} />
          </div>
        </header>
        <main className="grid grid-cols-1 items-start">{children}</main>
      </Tabs>
      <footer className="mx-auto max-w-page px-4 pb-6 text-caption text-secondary mobile:px-8">
        Delfos · {m.sample()}
      </footer>
    </div>
  );
}
