import type { MatchReceipt } from "@delfos/indexer/responses";
import { Button } from "@delfos/ui/components/button";
import { Crest, Pitch } from "@delfos/ui/components/illustrations";
import {
  Orbit,
  PolarStar,
  SkeletonBlock,
  SkeletonText,
} from "@delfos/ui/components/loading";
import { Moment } from "@delfos/ui/components/stage";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import football from "../assets/football.svg";
import { m } from "../paraglide/messages.js";
import { resultLabels } from "../trading/round-result";
import { moment } from "./format";
import { Probability, type useChart } from "./probability";

type Receipt = typeof MatchReceipt.Type;

function initials(club: string) {
  const words = club.match(/\p{L}+/gu) ?? [];
  const [first = ""] = words;

  return (words.length > 1 ? words.map(([letter]) => letter).join("") : first)
    .slice(0, 3)
    .toUpperCase();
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
  receipt,
  now,
  snapshot,
}: {
  receipt: Receipt | undefined;
  now: bigint;
  snapshot: ReturnType<typeof useChart>;
}) {
  const fixture = receipt?.rules.fixture;

  return (
    <section className="grid grid-cols-1 content-between gap-6 rounded-xl bg-hero-surface p-4 text-on-hero mobile:p-8 nav:col-span-7 wide:p-10">
      <div className="flex h-11 items-center justify-between gap-2 text-caption">
        <Button
          tone="plain"
          size="text"
          className="gap-2 text-caption"
          aria-label={m.back_markets()}
          render={<Link to="/markets" />}
        >
          <ArrowLeft size={18} />
          Premier League
        </Button>
        {fixture && (
          <span className="tabular-nums">{moment(fixture.kickoff)}</span>
        )}
      </div>
      <div className="grid gap-2">
        <Pitch>
          <div className="grid h-44 w-full grid-cols-versus place-items-center mobile:h-60">
            {fixture && (
              <>
                <div className="h-20 compact:h-24 mobile:h-28 wide:h-32">
                  <Crest initials={initials(fixture.home)} tone="orange" />
                </div>
                <img
                  src={football}
                  width="43"
                  height="43"
                  alt=""
                  className="size-10 mobile:size-14"
                />
                <div className="h-20 compact:h-24 mobile:h-28 wide:h-32">
                  <Crest initials={initials(fixture.away)} tone="lavender" />
                </div>
              </>
            )}
          </div>
        </Pitch>
        <div className="grid min-h-10 grid-cols-versus gap-x-10 text-center text-button text-balance wrap-anywhere mobile:gap-x-14">
          <SkeletonText tone="hero" filler="Home">
            {fixture?.home}
          </SkeletonText>
          <span />
          <SkeletonText tone="hero" filler="Away">
            {fixture?.away}
          </SkeletonText>
        </div>
      </div>
      <div className="grid min-h-27 content-center justify-items-center gap-2 text-center">
        {fixture ? (
          <>
            <h1 className="text-subtitle text-balance wrap-anywhere compact:text-headline mobile:text-title mobile:font-semibold">
              {m.home_win(fixture)}
            </h1>
            <p className="text-caption text-print-silver">{m.draw_rule()}</p>
          </>
        ) : (
          <SkeletonBlock tone="hero" className="h-20 w-full rounded-md" />
        )}
      </div>
      <Probability snapshot={snapshot} now={now} />
    </section>
  );
}
