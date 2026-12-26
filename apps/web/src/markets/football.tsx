import type {
  Football as Fixtures,
  MatchReceipt,
} from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { SkeletonBlock, Orbit, PolarStar } from "@delfos/ui/components/loading";
import { Detail, Moment } from "@delfos/ui/components/stage";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Sheet } from "@delfos/ui/components/overlays";
import { MarketGrid } from "../components/market-browser";
import { PageSection } from "../components/layout";
import { symbols } from "../components/market";
import { m } from "../paraglide/messages.js";
import { dollars } from "../trading/amounts";
import { transactionUrl } from "../trading/explorer";
import { resultLabels } from "../trading/round-result";
import { moment } from "./format";
import { indexes, useIndex } from "./indexed";
import { Probability, type useChart } from "./probability";

type Receipt = typeof MatchReceipt.Type;

export function Football({
  now,
  matches,
  list,
  onOpen,
}: {
  now: bigint;
  matches: typeof Fixtures.Type.matches;
  list: boolean;
  onOpen: (market: string) => void;
}) {
  const [limit, setLimit] = useState(6);

  return (
    <PageSection heading="h2" title="Premier League">
      <MarketGrid list={list}>
        {matches.slice(0, limit).map(({ market, fixture, cutoff, final }) => (
          <Button
            key={market}
            size="row"
            tone="plain"
            className={
              list ? "min-h-24 py-3" : "min-h-28 rounded-lg bg-surface p-4"
            }
            onClick={() => onOpen(market)}
          >
            <img src={symbols.football} width="36" height="36" alt="" />
            <span className="grid grow gap-1 text-button wrap-anywhere">
              {m.home_win(fixture)}
              <span className="text-caption text-secondary">
                {final
                  ? resultLabels[final.result]()
                  : now >= cutoff
                    ? m.pending_result()
                    : moment(cutoff)}
              </span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-secondary" />
          </Button>
        ))}
      </MarketGrid>
      {matches.length > limit && (
        <Button
          tone="ghost"
          className="justify-self-center"
          onClick={() => setLimit(limit + 6)}
        >
          {m.show_more()}
        </Button>
      )}
    </PageSection>
  );
}

export function MatchEvidence({
  receipt,
  transaction,
}: {
  receipt: Receipt;
  transaction?: string | undefined;
}) {
  const { claim, rules, final, listedBy } = receipt;
  const [, proposal, dispute] = claim;

  return (
    <div className="grid min-h-96 content-start gap-4 text-caption">
      <h2 className="text-subtitle text-balance">
        {m.home_win(rules.fixture)}
      </h2>
      <dl className="grid gap-1 tabular-nums">
        <Detail label={m.kickoff()}>{moment(rules.fixture.kickoff)}</Detail>
        <Detail label={m.match_arbiter()}>
          <a
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center underline"
            href={
              "https://stellar.expert/explorer/testnet/account/" + rules.arbiter
            }
          >
            Marcelo
          </a>
        </Detail>
        <Detail label={m.match_bond()}>{dollars(rules.bond)}</Detail>
        {proposal ? (
          <>
            <Detail label={m.match_proposal()}>
              {resultLabels[proposal.result[0]]()}
            </Detail>
            <Detail label={m.match_challenge()}>
              {moment(proposal.until)}
            </Detail>
          </>
        ) : (
          <Detail label={m.match_window()}>
            {m.match_minutes({ minutes: String(rules.window / 60n) })}
          </Detail>
        )}
        {dispute && (
          <Detail label={m.match_challenged()}>{moment(dispute.at)}</Detail>
        )}
        <Detail label={m.match_deadline()}>{moment(rules.deadline)}</Detail>
        {final && (
          <Detail
            label={
              final.reason === "Arbitrated" ? m.match_decision() : m.result()
            }
          >
            {resultLabels[final.result]()}
          </Detail>
        )}
      </dl>
      {final?.reason === "Deadline" && <p>{m.match_timeout()}</p>}
      {final?.result === "Void" && <p>{m.void_payout()}</p>}
      <div className="flex flex-wrap gap-x-4">
        {transaction && (
          <a
            href={transactionUrl(transaction)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.transaction()}
          </a>
        )}
        <a
          href={transactionUrl(listedBy)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.match_listing()}
        </a>
        {final && (
          <a
            href={transactionUrl(final.transaction)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.result()}
          </a>
        )}
      </div>
    </div>
  );
}

export function MatchHistory({
  market,
  transaction,
}: {
  market: string;
  transaction: string | undefined;
}) {
  const { data, error } = useIndex(indexes.match, "receipt/" + market);

  if (error) return <p className="min-h-96">{m.match_unavailable()}</p>;

  return data && data.market === market ? (
    <MatchEvidence receipt={data} transaction={transaction} />
  ) : (
    <SkeletonBlock className="h-96 rounded-md" />
  );
}

export function MatchResult({ receipt }: { receipt: Receipt }) {
  const { final, claim } = receipt;

  return (
    <Moment
      visual={
        <Orbit size="medium" isMoving={!final}>
          <PolarStar />
        </Orbit>
      }
    >
      <p role="status" className="text-headline">
        {final
          ? resultLabels[final.result]()
          : claim[0] === "Disputed"
            ? m.match_review()
            : m.pending_result()}
      </p>
      <p className="text-caption text-secondary">
        {final ? m.result() : m.match_closed()}
      </p>
    </Moment>
  );
}

export function MatchHero({
  onBack,
  receipt,
  now,
  snapshot,
}: {
  onBack: () => void;
  receipt: Receipt | undefined;
  now: bigint;
  snapshot: ReturnType<typeof useChart>;
}) {
  const fixture = receipt?.rules.fixture;

  return (
    <section className="grid min-h-96 grid-cols-1 content-between gap-6 rounded-xl bg-hero-surface p-4 text-on-hero mobile:min-h-112 mobile:p-8 nav:col-span-7 nav:self-stretch wide:p-10">
      <div className="flex h-11 items-center gap-2 text-caption">
        <Button
          tone="plain"
          size="text"
          className="mr-auto gap-2 text-caption"
          aria-label={m.back_markets()}
          onClick={onBack}
        >
          <ArrowLeft size={18} />
          Premier League
        </Button>
        {receipt && (
          <Sheet
            title={m.match_details()}
            closeLabel={m.close()}
            trigger={
              <Button
                tone="plain"
                size="text"
                aria-label={m.match_details()}
                className="text-caption underline"
              >
                {m.details()}
              </Button>
            }
          >
            <MatchEvidence receipt={receipt} />
          </Sheet>
        )}
      </div>
      <div className="grid min-h-32 content-center gap-3 compact:min-h-40 mobile:min-h-48">
        {fixture ? (
          <>
            <h1 className="text-subtitle text-balance wrap-anywhere compact:text-headline mobile:text-title mobile:font-semibold">
              {m.home_win(fixture)}
            </h1>
            <p className="text-caption">{m.draw_rule()}</p>
          </>
        ) : (
          <SkeletonBlock tone="hero" className="h-24 rounded-md" />
        )}
      </div>
      <Probability snapshot={snapshot} now={now} />
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 text-caption">
        {fixture ? (
          <>
            <span>{m.kickoff()}</span>
            <strong className="text-button">{moment(fixture.kickoff)}</strong>
          </>
        ) : (
          <SkeletonBlock tone="hero" className="h-6 w-full rounded-md" />
        )}
      </div>
    </section>
  );
}
