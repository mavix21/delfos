import type { MatchReceipt } from "@delfos/indexer/responses";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { RecordLink, RecordList } from "@delfos/ui/components/record";
import { Card } from "@delfos/ui/components/surface";
import {
  Step,
  Timeline,
  type TimelineStatus,
} from "@delfos/ui/components/timeline";
import {
  FileCheck,
  FileCode,
  FilePlus,
  Flag,
  Scale,
  Trophy,
  UserRound,
} from "lucide-react";
import type { ReactNode } from "react";

import footballIcon from "../assets/football.svg";
import { m } from "../paraglide/messages.js";
import { dollars } from "../trading/amounts";
import { accountUrl, contractUrl, transactionUrl } from "../trading/explorer";
import { resultLabels } from "../trading/round-result";
import { moment } from "./format";

type Receipt = typeof MatchReceipt.Type;

const iso = (time: bigint) => new Date(Number(time) * 1000).toISOString();

function finalText({ final }: Receipt) {
  if (!final) return m.step_final_text();

  if (final.reason === "Deadline") return m.step_timeout();
  const outcome = resultLabels[final.result]();

  const decision =
    final.reason === "Arbitrated"
      ? m.step_arbitrated({ outcome })
      : m.step_unchallenged({ outcome });

  return final.result === "Void" ? `${decision} ${m.void_payout()}` : decision;
}

function Moments({ receipt, now }: { receipt: Receipt; now: bigint }) {
  const { claim, rules, final } = receipt;
  const [, proposal, dispute] = claim;
  const { kickoff } = rules.fixture;
  const bond = dollars(rules.bond);
  const hasStarted = now >= kickoff;

  const isChallengeOver = Boolean(
    final || (proposal && !dispute && now >= proposal.until),
  );

  const reached = [
    hasStarted,
    Boolean(proposal || final),
    isChallengeOver,
    Boolean(final),
  ];

  const current = reached.indexOf(false);

  const status = (step: number): TimelineStatus =>
    reached[step] ? "complete" : step === current ? "current" : "upcoming";

  return (
    <Timeline label={m.how_decided()}>
      <Step
        icon={<img src={footballIcon} width="28" height="28" alt="" />}
        title={m.step_kickoff()}
        time={moment(kickoff)}
        moment={iso(kickoff)}
        status={status(0)}
      >
        {m.step_kickoff_text()}
      </Step>
      {(proposal || !final) && (
        <>
          <Step
            icon={<Flag size={20} />}
            title={m.step_report()}
            time={proposal && moment(proposal.at)}
            moment={proposal && iso(proposal.at)}
            status={status(1)}
          >
            {proposal
              ? m.step_reported({
                  outcome: resultLabels[proposal.result[0]](),
                  bond,
                })
              : m.step_report_text({ bond })}
          </Step>
          <Step
            icon={<Scale size={20} />}
            title={m.step_challenge()}
            time={
              proposal &&
              (dispute
                ? moment(dispute.at)
                : m.until({ time: moment(proposal.until) }))
            }
            moment={proposal && iso(dispute ? dispute.at : proposal.until)}
            status={status(2)}
          >
            {dispute
              ? m.step_challenged()
              : m.step_challenge_text({
                  minutes: String(rules.window / 60n),
                  bond,
                })}
          </Step>
        </>
      )}
      <Step
        icon={<Trophy size={20} />}
        title={m.step_final()}
        time={final ? undefined : m.by({ time: moment(rules.deadline) })}
        moment={final ? undefined : iso(rules.deadline)}
        status={status(3)}
      >
        {finalText(receipt)}
      </Step>
    </Timeline>
  );
}

export function MatchSteps({
  receipt,
  now,
}: {
  receipt: Receipt | undefined;
  now: bigint;
}) {
  return (
    <>
      <Card title={m.how_decided()}>
        <Reserved
          isReady={receipt !== undefined}
          size="min-h-140 compact:min-h-122 mobile:min-h-108 wide:min-h-86"
        >
          {receipt && <Moments receipt={receipt} now={now} />}
        </Reserved>
      </Card>
      <Card title={m.public_record()}>
        <Reserved isReady={receipt !== undefined} size="min-h-56">
          {receipt && (
            <RecordList>
              <RecordLink
                icon={<FileCode size={18} />}
                href={contractUrl(receipt.market)}
              >
                {m.record_contract()}
              </RecordLink>
              <RecordLink
                icon={<FilePlus size={18} />}
                href={transactionUrl(receipt.listedBy)}
              >
                {m.record_match()}
              </RecordLink>
              {receipt.final && (
                <RecordLink
                  icon={<FileCheck size={18} />}
                  href={transactionUrl(receipt.final.transaction)}
                >
                  {m.record_result()}
                </RecordLink>
              )}
              <RecordLink
                icon={<UserRound size={18} />}
                href={accountUrl(receipt.rules.arbiter)}
              >
                {m.record_arbiter()}
              </RecordLink>
            </RecordList>
          )}
        </Reserved>
      </Card>
    </>
  );
}

function Reserved({
  isReady,
  size,
  children,
}: {
  isReady: boolean;
  size: string;
  children: ReactNode;
}) {
  return (
    <div className={`grid content-start ${size}`}>
      {isReady ? children : <SkeletonBlock className="h-full rounded-md" />}
    </div>
  );
}
