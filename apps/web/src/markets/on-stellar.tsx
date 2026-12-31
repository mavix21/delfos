import { WEBAUTHN_VERIFIER } from "@delfos/account/release";
import { RESOLVER } from "@delfos/account/round";
import { BTC_FACTORY, eventPlan, USDC_SAC } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { Caption, Columns, Stack } from "@delfos/ui/components/layout";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { RecordLink, RecordList } from "@delfos/ui/components/record";
import { Card } from "@delfos/ui/components/surface";
import { Link } from "@tanstack/react-router";
import {
  ChartLine,
  CircleDollarSign,
  FilePlus,
  KeyRound,
  type LucideIcon,
  Scale,
  UserRound,
} from "lucide-react";

import { feeds } from "../../../../contracts/deployments/testnet-btc.json";
import { PageSection } from "../components/layout";
import { m } from "../paraglide/messages.js";
import { useProduct } from "../product";
import { contractUrl } from "../trading/explorer";

type Contract = { label: string; address: string; Icon: LucideIcon };

function ContractLink({ label, address, Icon }: Contract) {
  return (
    <RecordLink
      icon={<Icon size={18} />}
      href={contractUrl(address)}
      detail={`${address.slice(0, 4)}…${address.slice(-4)}`}
    >
      {label}
    </RecordLink>
  );
}

function Contracts({
  title,
  contracts,
}: {
  title: string;
  contracts: ReadonlyArray<Contract>;
}) {
  return (
    <Card title={title}>
      <RecordList>
        {contracts.map((contract) => (
          <ContractLink key={contract.address} {...contract} />
        ))}
      </RecordList>
    </Card>
  );
}

function YourAccount() {
  const { account } = useProduct();

  return (
    <Card title={m.your_account()}>
      <div className="grid min-h-14 items-center">
        {account === undefined ? (
          <SkeletonBlock className="h-14 rounded-md" />
        ) : account ? (
          <RecordList>
            <ContractLink
              label={m.account_record()}
              address={account}
              Icon={UserRound}
            />
          </RecordList>
        ) : (
          <Button tone="neutral" render={<Link to="/" />}>
            {m.get_started()}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function OnStellar() {
  return (
    <PageSection title={m.on_stellar()}>
      <Caption>{m.on_stellar_note()}</Caption>
      <Columns>
        <Stack spacious>
          <Contracts
            title={m.delfos_contracts()}
            contracts={[
              {
                label: m.contract_rounds(),
                address: BTC_FACTORY,
                Icon: FilePlus,
              },
              {
                label: m.contract_round_results(),
                address: RESOLVER,
                Icon: Scale,
              },
              {
                label: m.contract_matches(),
                address: eventPlan.factory,
                Icon: FilePlus,
              },
              {
                label: m.contract_match_results(),
                address: eventPlan.resolver,
                Icon: Scale,
              },
            ]}
          />
          <YourAccount />
        </Stack>
        <Contracts
          title={m.also_used()}
          contracts={[
            {
              label: m.contract_dollars(),
              address: USDC_SAC,
              Icon: CircleDollarSign,
            },
            {
              label: m.contract_passkeys(),
              address: WEBAUTHN_VERIFIER,
              Icon: KeyRound,
            },
            {
              label: m.contract_price({ source: "Reflector" }),
              address: feeds.reflector,
              Icon: ChartLine,
            },
            {
              label: m.contract_price({ source: "RedStone" }),
              address: feeds.redstone,
              Icon: ChartLine,
            },
            {
              label: m.contract_price({ source: "Chainlink" }),
              address: feeds.chainlink,
              Icon: ChartLine,
            },
          ]}
        />
      </Columns>
    </PageSection>
  );
}
