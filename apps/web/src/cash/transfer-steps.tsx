import { Button } from "@delfos/ui/components/button";
import { Orbit } from "@delfos/ui/components/loading";
import { Detail, Step } from "@delfos/ui/components/stage";
import {
  ArrowUpRight,
  Check,
  ClipboardPen,
  Fingerprint,
  Landmark,
  Undo2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";

import { m } from "../paraglide/messages.js";
import { dollars } from "../trading/amounts";
import { transactionUrl } from "../trading/explorer";
import { problems } from "./problems";
import type { TransferRecord } from "./record";
import type { Transfer } from "./use-transfer";

type StepProps = {
  record: TransferRecord;
  transfer: Transfer;
  cash: bigint | undefined;
  onDone: () => void;
};

const LATE = 300_000;

const icon = { size: 40, "aria-hidden": true } as const;

const toneOf = ({ direction }: TransferRecord) =>
  direction === "withdraw" ? "lavender" : "orange";

const Title = ({ children }: { children: ReactNode }) => (
  <p className="text-subtitle text-balance">{children}</p>
);

const Amount = ({ value, label }: { value: bigint; label: string }) => (
  <>
    <p className="text-amount">{dollars(value)}</p>
    <p className="text-button">{label}</p>
  </>
);

const Cancel = ({
  transfer,
  label = m.setup_cancel(),
}: {
  transfer: Transfer;
  label?: string;
}) => (
  <Button tone="ghost" disabled={transfer.isWorking} onClick={transfer.clear}>
    {label}
  </Button>
);

const isUnsent = ({ signed, hash }: TransferRecord) =>
  signed !== undefined && hash === undefined;

function DetailsLink({
  href,
  label,
  isMain = false,
}: {
  href: string | undefined;
  label: string;
  isMain?: boolean;
}) {
  return (
    href && (
      <Button
        tone={isMain ? "orange" : "ghost"}
        className={isMain ? "min-h-14" : ""}
        render={<a href={href} target="_blank" rel="noreferrer" />}
      >
        {label}
        <ArrowUpRight size={18} />
      </Button>
    )
  );
}

function Fee({ sent, received }: { sent: bigint; received: bigint | null }) {
  return (
    received !== null &&
    sent > received && (
      <Detail label={m.partner_fee()}>{dollars(sent - received, "up")}</Detail>
    )
  );
}

function FormStep({ record, transfer }: StepProps) {
  const { failure, openPage } = transfer;

  return (
    <Step
      visual={
        <Orbit size="medium" tone={toneOf(record)}>
          <ClipboardPen {...icon} />
        </Orbit>
      }
      title={<Title>{m.fill_details()}</Title>}
      note={failure && problems[failure]()}
      actions={
        <>
          <Button tone="orange" className="min-h-14" onClick={openPage}>
            {m.open_form()}
            <ArrowUpRight size={20} />
          </Button>
          <Cancel transfer={transfer} />
        </>
      }
    >
      {record.direction === "deposit" ? m.deposit_form() : m.withdraw_form()}
    </Step>
  );
}

function PartnerStep({ record, transfer }: StepProps) {
  const { failure, sighting } = transfer;
  const isPayment = sighting?.progress === "payment";

  return (
    <Step
      visual={
        <Orbit size="medium" tone={toneOf(record)}>
          <Landmark {...icon} />
        </Orbit>
      }
      title={
        <Title>{isPayment ? m.send_bank_money() : m.partner_needs_you()}</Title>
      }
      note={failure && m.partner_waiting()}
      actions={
        <>
          <DetailsLink isMain href={sighting?.details} label={m.see_how()} />
          <Cancel transfer={transfer} />
        </>
      }
    />
  );
}

function ConfirmStep({ record, transfer, cash }: StepProps) {
  const { failure, sighting, withdraw } = transfer;
  const amount = sighting?.withdrawal?.amount;
  const received = sighting?.received ?? null;
  const isShort = amount !== undefined && cash !== undefined && amount > cash;

  if (amount === undefined)
    return (
      <Step
        visual={
          <Orbit size="medium" tone={toneOf(record)}>
            <X {...icon} />
          </Orbit>
        }
        title={<Title>{m.transfer_failed()}</Title>}
        actions={<Cancel transfer={transfer} />}
      >
        {m.terms_unclear()}
      </Step>
    );

  return (
    <Step
      visual={
        <Orbit size="medium" tone={toneOf(record)}>
          <Landmark {...icon} />
        </Orbit>
      }
      title={
        received === null ? (
          <Amount value={amount} label={m.from_cash()} />
        ) : (
          <Amount value={received} label={m.bank_gets()} />
        )
      }
      details={
        <>
          <Detail label={m.from_cash()}>{dollars(amount, "up")}</Detail>
          <Fee sent={amount} received={received} />
        </>
      }
      note={isShort ? m.no_cash() : failure && problems[failure]()}
      actions={
        <>
          <Button
            tone="orange"
            className="min-h-14"
            disabled={isShort || cash === undefined}
            pendingAnnouncement={m.waiting_device()}
            onClick={withdraw}
          >
            <Fingerprint className="max-compact:hidden" />
            {m.withdraw_amount({ amount: dollars(amount, "up") })}
          </Button>
          <Cancel transfer={transfer} />
        </>
      }
    />
  );
}

function MovingStep({ record, transfer }: StepProps) {
  const { failure, sighting } = transfer;
  const isLate = Date.now() > (record.formSentAt ?? record.startedAt) + LATE;

  return (
    <Step
      visual={
        <Orbit isMoving size="medium">
          <Landmark {...icon} />
        </Orbit>
      }
      title={
        <Title>
          {!sighting && !record.signed
            ? m.checking_transfer()
            : record.direction === "deposit"
              ? m.deposit_moving()
              : m.withdraw_moving()}
        </Title>
      }
      note={failure && m.partner_waiting()}
      actions={
        <>
          <DetailsLink href={sighting?.details} label={m.see_details()} />
          {isLate && !isUnsent(record) && (
            <Cancel transfer={transfer} label={m.stop_waiting()} />
          )}
        </>
      }
    >
      {isLate ? m.moving_late() : m.moving_note()}
    </Step>
  );
}

function SignInStep({ record, transfer }: StepProps) {
  const { failure, signInAgain } = transfer;

  return (
    <Step
      visual={
        <Orbit size="medium" tone={toneOf(record)}>
          <Fingerprint {...icon} />
        </Orbit>
      }
      title={<Title>{m.confirm_you()}</Title>}
      note={failure && problems[failure]()}
      actions={
        <>
          <Button
            tone="orange"
            className="min-h-14"
            pendingAnnouncement={m.waiting_device()}
            onClick={signInAgain}
          >
            <Fingerprint className="max-compact:hidden" />
            {m.continue()}
          </Button>
          {!isUnsent(record) && <Cancel transfer={transfer} />}
        </>
      }
    >
      {m.confirm_you_note()}
    </Step>
  );
}

function DoneStep({ record, transfer, onDone }: StepProps) {
  const { sighting } = transfer;
  const deposits = record.direction === "deposit";
  const received = sighting?.arrived ?? sighting?.received ?? null;
  const sent = sighting?.sent ?? null;
  const hash = record.hash ?? sighting?.hash;

  return (
    <Step
      visual={
        <Orbit size="medium" tone={toneOf(record)}>
          <Check {...icon} />
        </Orbit>
      }
      title={
        received === null ? (
          <Title>{m.sent_to_bank()}</Title>
        ) : (
          <Amount
            value={received}
            label={deposits ? m.cash_added() : m.sent_to_bank()}
          />
        )
      }
      details={
        <>
          {sent !== null && (
            <>
              <Detail label={deposits ? m.you_sent() : m.from_cash()}>
                {dollars(sent, "up")}
              </Detail>
              <Fee sent={sent} received={received} />
            </>
          )}
          {hash && (
            <Detail label={m.transaction()}>
              <a
                className="flex items-center gap-1 underline"
                href={transactionUrl(hash)}
                target="_blank"
                rel="noreferrer"
              >
                {m.view_transaction()}
                <ArrowUpRight size={16} />
              </a>
            </Detail>
          )}
        </>
      }
      actions={
        <Button className="min-h-14" onClick={onDone}>
          {m.done()}
        </Button>
      }
    />
  );
}

function StoppedStep({ record, transfer, onDone }: StepProps) {
  const { sighting } = transfer;
  const isReturned = sighting?.progress === "refunded";

  return (
    <Step
      visual={
        <Orbit size="medium">
          {isReturned ? <Undo2 {...icon} /> : <X {...icon} />}
        </Orbit>
      }
      title={
        <Title>
          {isReturned ? m.transfer_returned() : m.transfer_failed()}
        </Title>
      }
      actions={
        <>
          <Button className="min-h-14" onClick={onDone}>
            {m.done()}
          </Button>
          <DetailsLink href={sighting?.details} label={m.see_details()} />
        </>
      }
    >
      {isReturned
        ? null
        : record.direction === "deposit"
          ? m.deposit_not_added()
          : record.hash
            ? m.withdraw_stuck()
            : m.withdraw_not_taken()}
    </Step>
  );
}

const steps = {
  form: FormStep,
  partner: PartnerStep,
  confirm: ConfirmStep,
  moving: MovingStep,
  "sign-in": SignInStep,
  done: DoneStep,
  stopped: StoppedStep,
};

function stepOf(
  { direction, signed }: TransferRecord,
  { isOver, isSignedOut, sighting }: Transfer,
): keyof typeof steps {
  if (isSignedOut) return "sign-in";

  if (!sighting) return "moving";

  if (isOver) return sighting.progress === "completed" ? "done" : "stopped";

  if (signed) return "moving";

  switch (sighting.progress) {
    case "form":
      return "form";
    case "payment":
      return direction === "withdraw" ? "confirm" : "partner";
    case "attention":
      return "partner";
    default:
      return "moving";
  }
}

export function TransferSteps(props: StepProps) {
  const step = stepOf(props.record, props.transfer);
  const Current = steps[step];

  return <Current key={step} {...props} />;
}
