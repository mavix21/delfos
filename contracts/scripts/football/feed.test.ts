import { assert, it } from "@effect/vitest";
import { type Match, outcome } from "./feed.ts";

const fixture = {
  id: 321,
  home: "Everton",
  away: "Sunderland",
  kickoff: 1798297200,
};

const finished: Match = {
  competition: { code: "PL" },
  id: 321,
  utcDate: "2026-12-26T15:00:00Z",
  homeTeam: { shortName: "Everton" },
  awayTeam: { shortName: "Sunderland" },
  status: "FINISHED",
  score: { winner: "HOME_TEAM", fullTime: { home: 2, away: 1 } },
};

const cases: ReadonlyArray<{
  name: string;
  match: Match;
  result: "Yes" | "No" | null;
}> = [
  { name: "a home win", match: finished, result: "Yes" },
  {
    name: "a draw",
    match: {
      ...finished,
      score: { winner: "DRAW", fullTime: { home: 0, away: 0 } },
    },
    result: "No",
  },
  {
    name: "a lead before the whistle",
    match: { ...finished, status: "IN_PLAY" },
    result: null,
  },
  {
    name: "a rescheduled kickoff",
    match: { ...finished, utcDate: "2026-12-27T15:00:00Z" },
    result: null,
  },
  {
    name: "a winner contradicting the score",
    match: { ...finished, score: { ...finished.score, winner: "AWAY_TEAM" } },
    result: null,
  },
];

it.each(cases)(
  "checks $name before committing the bond",
  ({ match, result }) => {
    assert.strictEqual(outcome(fixture, match), result);
  },
);
