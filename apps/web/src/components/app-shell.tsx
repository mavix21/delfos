import { Button } from "@delfos/ui/components/button";
import { Navigation } from "@delfos/ui/components/navigation";
import { Sheet, Tooltip } from "@delfos/ui/components/overlays";
import { Segments } from "@delfos/ui/components/segments";
import { Link } from "@tanstack/react-router";
import { Moon, Sun, UserRound } from "lucide-react";
import type { ReactNode } from "react";

import { m } from "../paraglide/messages.js";
import { getLocale, setLocale } from "../paraglide/runtime.js";
import { usePreferences } from "../preferences";

function Account({ balance }: { balance: ReactNode }) {
  const { theme, setTheme } = usePreferences();
  const dark = theme === "dark";
  const label = dark ? m.light() : m.dark();

  return (
    <div className="ml-auto flex items-center gap-1 compact:gap-2 desktop:gap-4">
      <Tooltip label={label}>
        <Button
          className="max-compact:hidden"
          tone="ghost"
          size="icon"
          aria-label={label}
          onClick={() => setTheme(dark ? "light" : "dark")}
        >
          {dark ? <Sun size={24} /> : <Moon size={24} />}
        </Button>
      </Tooltip>
      {balance}
      <Sheet
        closeLabel={m.close()}
        title={m.preferences()}
        trigger={
          <Button tone="lavender" size="avatar" aria-label={m.preferences()}>
            <UserRound size={20} />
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
              onChange={setTheme}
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
  label,
  links,
  balance,
  footer,
  children,
}: {
  label: string;
  links: ReactNode;
  balance: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="bg-canvas font-body text-body text-primary antialiased transition-colors duration-move ease-out-quint motion-reduce:transition-none max-nav:pb-navigation">
      <div className="min-h-dvh">
        <header className="px-4 mobile:px-8">
          <div className="mx-auto flex h-20 max-w-page items-center justify-between gap-1 nav:h-22 nav:gap-8 desktop:gap-24">
            <Link to="/" className="min-w-0 rounded-sm">
              <img
                className="w-20 min-w-0 compact:w-32 dark:brightness-0 dark:invert nav:w-36"
                src="/logo.svg"
                alt="Delfos"
                width="150"
                height="37"
              />
            </Link>
            <div className="h-11">
              <Navigation label={label}>{links}</Navigation>
            </div>
            <Account balance={balance} />
          </div>
        </header>
        <main id="content">{children}</main>
      </div>
      {footer}
    </div>
  );
}
