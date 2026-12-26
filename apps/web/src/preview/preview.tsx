import { useNavigation } from "../components/navigation";
import { Button } from "@delfos/ui/components/button";
import { VisuallyHidden } from "@delfos/ui/components/layout";
import { Sheet } from "@delfos/ui/components/overlays";
import { CashPanel } from "../components/panels";
import { m } from "../paraglide/messages.js";
import { TabPanel } from "@delfos/ui/components/tabs";
import { AppShell, type Theme } from "../components/app-shell";
import { Markets } from "./markets";
import { Portfolio } from "./portfolio";
import { Styles } from "./styles";

export type { Theme };

export function Preview(props: {
  theme: Theme;
  changeTheme: (theme: Theme) => void;
}) {
  const { section = "markets", show } = useNavigation();

  return (
    <AppShell
      {...props}
      isPreview
      section={section}
      onSection={show}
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
    >
      <TabPanel value="markets">
        <Markets />
      </TabPanel>
      <TabPanel value="live">
        <Markets live />
      </TabPanel>
      <TabPanel value="portfolio">
        <Portfolio />
      </TabPanel>
      <TabPanel value="styles">
        <Styles />
      </TabPanel>
    </AppShell>
  );
}
