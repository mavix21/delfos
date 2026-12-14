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
  return (
    <AppShell {...props}>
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
