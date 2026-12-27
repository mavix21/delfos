import { Foundations } from "@delfos/ui/components/foundations";
import { Button } from "@delfos/ui/components/button";
import {
  Checkbox,
  Field,
  Input,
  Select,
  Switch,
} from "@delfos/ui/components/fields";
import {
  Orbit,
  PolarStar,
  SkeletonBlock,
  SkeletonText,
  Spinner,
} from "@delfos/ui/components/loading";
import { Crest, Pitch, Slope } from "@delfos/ui/components/illustrations";
import { Step, Timeline } from "@delfos/ui/components/timeline";
import { Dialog, Popover } from "@delfos/ui/components/overlays";
import { Badge, Card, NumberDisplay } from "@delfos/ui/components/surface";
import { Toaster, useToast } from "@delfos/ui/components/toast";
import { Flag, Scale, Trophy } from "lucide-react";
import { useState } from "react";
import { m } from "../paraglide/messages.js";
import { PageSection } from "../components/layout";
import {
  Row,
  Columns,
  Stack,
  SectionTitle,
  Caption,
} from "@delfos/ui/components/layout";
import { TradePanel, CashPanel } from "../components/panels";

function Examples() {
  const [limit, setLimit] = useState("100");
  const [high, setHigh] = useState(false);
  const notify = useToast();

  return (
    <Columns>
      <Stack spacious>
        <Card>
          <TradePanel initialOutcome="yes" yes={58} round />
        </Card>
        <Card>
          <Row spread>
            <NumberDisplay mono value={high ? "$96,420.50" : "$96,400.00"} />

            <Button size="small" tone="outline" onClick={() => setHigh(!high)}>
              {m.new_price()}
            </Button>
          </Row>
          <Row>
            <Badge tone="gain">+$18.10</Badge>
            <Badge tone="live">01:18</Badge>
            <Badge>{m.complete()}</Badge>
            <Badge tone="cool">{m.won()}</Badge>
            <Badge tone="warm">{m.on_way()}</Badge>
          </Row>
        </Card>
        <Card>
          <Row spread>
            <Orbit isMoving>
              <PolarStar />
            </Orbit>
            <Orbit size="medium" tone="orange" progress={high ? 1 : 0.35}>
              <PolarStar />
            </Orbit>
            <Spinner size={20} />
          </Row>
          <Row spread>
            <span className="text-headline">
              <SkeletonText filler="00.00" />
            </span>
            <SkeletonBlock className="h-11 w-24 rounded-full" />
          </Row>
        </Card>
        <div className="grid gap-4 rounded-xl bg-hero-surface p-4 text-on-hero mobile:p-8">
          <Pitch>
            <div className="flex h-44 w-full items-center justify-around">
              <div className="h-24">
                <Crest initials="ARS" tone="orange" />
              </div>
              <div className="h-24">
                <Crest initials="CHE" tone="lavender" />
              </div>
            </div>
          </Pitch>
          <div className="grid grid-cols-2 gap-4">
            <Slope direction="up" />
            <Slope direction="down" />
          </div>
        </div>
        <Card title={m.how_decided()}>
          <Timeline label={m.how_decided()}>
            <Step
              icon={<Flag size={20} />}
              title={m.step_kickoff()}
              time={m.dec26()}
              status="complete"
            >
              {m.step_kickoff_text()}
            </Step>
            <Step
              icon={<Scale size={20} />}
              title={m.step_challenge()}
              status="current"
            >
              {m.step_challenge_text({ minutes: "60", bond: "$10.00" })}
            </Step>
            <Step
              icon={<Trophy size={20} />}
              title={m.step_final()}
              status="upcoming"
            >
              {m.step_final_text()}
            </Step>
          </Timeline>
        </Card>
      </Stack>
      <Card>
        <Row>
          <Dialog
            title={m.amount_example()}
            closeLabel={m.close()}
            trigger={<Button>{m.amount_example()}</Button>}
          >
            <CashPanel />
          </Dialog>
          <Popover
            title={m.details()}
            trigger={<Button tone="neutral">{m.show_details()}</Button>}
          >
            <Stack>
              <Caption>{m.demo()}</Caption>
              <Switch label={m.alerts()} />
            </Stack>
          </Popover>
        </Row>
        <Field label={m.search()}>
          <Input type="search" placeholder="Bitcoin" />
        </Field>
        <Select
          label={m.daily_limit()}
          value={limit}
          onChange={setLimit}
          options={["50", "100", "250"].map((value) => ({
            value,
            label: `$${value}`,
          }))}
        />
        <Switch label={m.alerts()} defaultChecked />
        <Checkbox label={m.updates()} />
        <Button
          onClick={async () => {
            await new Promise<void>((resolve) =>
              window.setTimeout(resolve, 600),
            );
            notify(m.saved());
          }}
        >
          {m.show()}
        </Button>
        <Button disabled>{m.settling()}</Button>
      </Card>
      <Toaster
        label={m.notifications()}
        notify={notify}
        closeLabel={m.close()}
      />
    </Columns>
  );
}

export function Styles() {
  return (
    <PageSection title={m.preview()}>
      <SectionTitle>{m.components()}</SectionTitle>
      <Examples />
      <Foundations
        colorsTitle={m.colors()}
        typeTitle={m.typography()}
        spacingTitle={m.spacing()}
        radiiTitle={m.radii()}
      />
    </PageSection>
  );
}
