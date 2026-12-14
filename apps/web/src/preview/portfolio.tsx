import { Button } from "@delfos/ui/components/button";
import { symbols } from "../components/market";
import { Sheet } from "@delfos/ui/components/overlays";
import { Badge, Card } from "@delfos/ui/components/surface";
import { ArrowDownToLine, Plus } from "lucide-react";
import { Balance, Activity, WithdrawalIcon } from "../components/activity";
import { m } from "../paraglide/messages.js";
import { CashPanel } from "../components/panels";
import { PageSection } from "../components/layout";
import { Columns } from "@delfos/ui/components/layout";

export function Portfolio() {
  return (
    <PageSection title={m.portfolio()}>
      <Columns>
        <Card title={m.cash()}>
          <Balance amount="$248.50">
            <Sheet
              closeLabel={m.close()}
              title={m.add_cash()}
              trigger={
                <Button tone="orange">
                  <Plus size={20} />
                  {m.add_cash()}
                </Button>
              }
            >
              <CashPanel />
            </Sheet>
            <Sheet
              closeLabel={m.close()}
              title={m.cash_out()}
              trigger={
                <Button tone="neutral">
                  <ArrowDownToLine size={20} />
                  {m.cash_out()}
                </Button>
              }
            >
              <CashPanel withdraw />
            </Sheet>
          </Balance>
        </Card>
        <Card title={m.activity()}>
          <Activity
            icon={<img src={symbols.bitcoin} alt="" width="36" height="36" />}
            title={m.payout()}
            subtitle="Bitcoin · 10:05"
            amount="+$43.10"
            status={<Badge tone="cool">{m.won()}</Badge>}
          />
          <Activity
            icon={<img src={symbols.football} alt="" width="36" height="36" />}
            title={m.outcome()}
            subtitle="Arsenal · 10:01"
            amount="−$25.00"
            status={<Badge>{m.complete()}</Badge>}
          />
          <Activity
            icon={<WithdrawalIcon />}
            title={m.cash_out()}
            subtitle="••1842 · 9:42"
            amount="−$100.00"
            status={<Badge tone="warm">{m.on_way()}</Badge>}
          />
        </Card>
      </Columns>
    </PageSection>
  );
}
