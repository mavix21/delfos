import type { Direction } from "@delfos/account/anchor";
import { Button } from "@delfos/ui/components/button";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { Sheet } from "@delfos/ui/components/overlays";
import { ArrowDownToLine, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";

import { m } from "../paraglide/messages.js";
import type { Account } from "./record";
import { StartStep } from "./start-step";
import { TransferSteps } from "./transfer-steps";
import { useTransfer } from "./use-transfer";

const names = {
  deposit: { title: m.add_cash, view: m.view_deposit },
  withdraw: { title: m.withdraw, view: m.view_withdrawal },
};

export function CashActions({
  account,
  cash,
  onMoved,
}: {
  account: Account | null;
  cash: bigint | undefined;
  onMoved: () => void;
}) {
  const transfer = useTransfer(account, onMoved);
  const { record, isOver, clear } = transfer;
  const [isOpen, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Direction>("deposit");
  const direction = record?.direction ?? chosen;

  function open(next: Direction) {
    setChosen(next);
    setOpen(true);
  }

  function settle(isStillOpen: boolean) {
    if (!isStillOpen && isOver) void clear();
  }

  return (
    <>
      {record === undefined ? (
        <SkeletonBlock className="h-12 rounded-full" />
      ) : record ? (
        <Button tone="orange" onClick={() => open(record.direction)}>
          {names[record.direction].view()}
          <ChevronRight size={20} />
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button
            tone="orange"
            className="grow"
            onClick={() => open("deposit")}
          >
            <Plus size={20} className="max-compact:hidden" />
            {m.add_cash()}
          </Button>
          <Button
            tone="neutral"
            className="grow"
            onClick={() => open("withdraw")}
          >
            <ArrowDownToLine size={20} className="max-compact:hidden" />
            {m.withdraw()}
          </Button>
        </div>
      )}
      <Sheet
        title={names[direction].title()}
        closeLabel={m.close()}
        open={isOpen}
        onOpenChange={setOpen}
        onOpenChangeComplete={settle}
      >
        {record ? (
          <TransferSteps
            record={record}
            transfer={transfer}
            cash={cash}
            onDone={() => setOpen(false)}
          />
        ) : (
          <StartStep
            key={direction}
            direction={direction}
            transfer={transfer}
            cash={cash}
          />
        )}
      </Sheet>
    </>
  );
}
