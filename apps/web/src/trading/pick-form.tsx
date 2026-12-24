import { Button } from "@delfos/ui/components/button";
import { CurrencyField } from "@delfos/ui/components/fields";
import { Segments } from "@delfos/ui/components/segments";
import { InlineTabs } from "@delfos/ui/components/tabs";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";

import { m } from "../paraglide/messages.js";
import type { Pick } from "./pick";

const PRESETS = ["2", "5", "10"];

export function PickForm({
  pick,
  shown,
  belowCent,
  invalid,
  disabled,
  hasHolding,
  onChange,
}: {
  pick: Pick;
  shown: string;
  belowCent: boolean;
  invalid: boolean;
  disabled: boolean;
  hasHolding: boolean;
  onChange: (pick: Pick) => void;
}) {
  const buy = pick.action === "buy";
  const setInput = (input: string | null) => onChange({ ...pick, input });

  return (
    <InlineTabs
      disabled={disabled}
      label={m.trade()}
      value={pick.action}
      options={[
        { value: "buy", label: m.buy() },
        { value: "sell", label: m.sell_position() },
      ]}
      onChange={(action) =>
        onChange({ ...pick, action, input: action === "buy" ? "2" : null })
      }
    >
      <fieldset
        inert={disabled}
        disabled={disabled}
        className="grid min-w-0 grid-cols-1 gap-6 pt-2"
      >
        <Segments
          variant="choice"
          label={m.outcome()}
          value={pick.outcome}
          options={[
            {
              value: "Yes",
              label: (
                <>
                  <ArrowUpRight size={18} />
                  {m.yes()}
                </>
              ),
            },
            {
              value: "No",
              label: (
                <>
                  <ArrowDownRight size={18} />
                  {m.no()}
                </>
              ),
            },
          ]}
          onChange={(outcome) =>
            onChange({ ...pick, outcome, input: buy ? pick.input : null })
          }
        />
        <CurrencyField
          prefix={belowCent ? "<$" : "$"}
          description={belowCent ? m.less_than_cent() : undefined}
          label={buy ? m.cost() : m.give_up()}
          value={shown}
          invalid={invalid}
          onChange={setInput}
        >
          <div className="flex gap-2">
            {buy &&
              PRESETS.map((preset) => (
                <Button
                  key={preset}
                  className="min-w-12 mobile:min-w-16"
                  size="small"
                  tone={pick.input === preset ? "contrast" : "outline"}
                  aria-pressed={pick.input === preset}
                  onClick={() => setInput(preset)}
                >
                  ${preset}
                </Button>
              ))}
            {!buy && (
              <Button
                className="min-w-12 mobile:min-w-16"
                size="small"
                disabled={!hasHolding}
                tone={
                  hasHolding && pick.input === null ? "contrast" : "outline"
                }
                aria-pressed={hasHolding && pick.input === null}
                onClick={() => setInput(null)}
              >
                {m.full()}
              </Button>
            )}
          </div>
        </CurrencyField>
      </fieldset>
    </InlineTabs>
  );
}
