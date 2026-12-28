import { assert, it } from "@effect/vitest";

import type { Match } from "./feed.ts";
import { chooseMatches, type Outlook } from "./listings.ts";

const NOW = "2026-12-28T19:30:00Z";
const DOLLAR = 10_000_000n;

const CLUBS = {
  Everton: "Everton",
  Tottenham: "Tottenham Hotspur",
  "Hull City": "Hull City",
};

const fixture = (
  id: number,
  home: keyof typeof CLUBS,
  utcDate: string,
  status = "TIMED",
): Match => ({
  competition: { code: "PL" },
  id,
  utcDate,
  homeTeam: { shortName: home },
  awayTeam: { shortName: "Chelsea" },
  status,
  score: { winner: null, fullTime: { home: null, away: null } },
});

const published = (home: keyof typeof CLUBS, kickoff: string) => ({
  kickoff,
  kickoffTimezone: "GMT" as const,
  period: "PreMatch",
  homeTeam: { name: CLUBS[home] },
  awayTeam: { name: "Chelsea" },
});

const outlook: Outlook = {
  now: Date.parse(NOW) / 1000,
  matches: [
    fixture(3, "Everton", "2026-12-29T20:15:00Z"),
    fixture(2, "Tottenham", "2026-12-29T19:30:00Z"),
    fixture(1, "Hull City", "2026-12-29T19:30:00Z"),
  ],
  premierLeague: {
    data: [
      published("Everton", "2026-12-29 20:15:00"),
      published("Tottenham", "2026-12-29 19:30:00"),
      published("Hull City", "2026-12-29 19:30:00"),
    ],
  },
  unresolved: 0,
  funds: 1280n * DOLLAR,
};

const alone = (utcDate: string, kickoff: string, status?: string) => ({
  matches: [fixture(1, "Hull City", utcDate, status)],
  premierLeague: { data: [published("Hull City", kickoff)] },
});

const cases: ReadonlyArray<{
  name: string;
  change: Partial<Outlook>;
  choices: ReadonlyArray<readonly [id: number, choice: string]>;
}> = [
  { name: "the nearest kickoff", change: {}, choices: [[1, "List"]] },
  {
    name: "a kickoff 48 hours away",
    change: alone("2026-12-30T19:30:00Z", "2026-12-30 19:30:00"),
    choices: [[1, "List"]],
  },
  {
    name: "a kickoff past 48 hours",
    change: alone("2026-12-30T19:31:00Z", "2026-12-30 19:31:00"),
    choices: [],
  },
  {
    name: "a match that already started",
    change: alone("2026-12-28T19:30:00Z", "2026-12-28 19:30:00"),
    choices: [],
  },
  {
    name: "an unconfirmed kickoff",
    change: alone("2026-12-29T19:30:00Z", "2026-12-29 19:30:00", "SCHEDULED"),
    choices: [[1, "Unconfirmed"]],
  },
  {
    name: "the next match when the sources disagree or one is silent",
    change: {
      premierLeague: {
        data: [
          published("Everton", "2026-12-29 20:15:00"),
          published("Hull City", "2026-12-29 20:00:00"),
        ],
      },
    },
    choices: [
      [1, "Unconfirmed"],
      [2, "Unconfirmed"],
      [3, "List"],
    ],
  },
  {
    name: "a third match with its money and every deposit",
    change: { unresolved: 2, funds: 780n * DOLLAR },
    choices: [[1, "List"]],
  },
  {
    name: "a third match that would eat into the BTC rounds",
    change: { unresolved: 2, funds: 780n * DOLLAR - 1n },
    choices: [[1, "Unfunded"]],
  },
  {
    name: "a fourth unresolved match",
    change: { unresolved: 3 },
    choices: [[1, "Full"]],
  },
];

it.each(cases)(
  "decides on $name before spending the house's money",
  ({ change, choices }) => {
    assert.deepStrictEqual(
      chooseMatches({ ...outlook, ...change }).map(
        ({ _tag, fixture: { id } }) => [id, _tag],
      ),
      choices.map(([id, choice]) => [id, choice]),
    );
  },
);
