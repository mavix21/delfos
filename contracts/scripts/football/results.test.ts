import { assert, it } from "@effect/vitest";

import { Effect, Schema } from "effect";

import type { Match } from "./feed.ts";
import { decide, type Responses, SportsDbEvents, Verdict } from "./results.ts";

const fixture = {
  id: 321,
  home: "Man United",
  away: "Nottingham",
  kickoff: 1798389000,
};

const KICKOFF = "2026-12-27T16:30:00";
const POSTPONED_KICKOFF = "2026-12-28T16:30:00";

const footballData = (
  status: string,
  home: number | null = null,
  away: number | null = null,
  winner: Match["score"]["winner"] = null,
  kickoff = KICKOFF,
): Match => ({
  competition: { code: "PL" },
  id: 321,
  utcDate: `${kickoff}Z`,
  homeTeam: { shortName: "Man United" },
  awayTeam: { shortName: "Nottingham" },
  status,
  score: { winner, fullTime: { home, away } },
});

const premierLeague = (
  period: string,
  home = 0,
  away = 0,
  kickoff = KICKOFF,
  opponent = "Nottingham Forest",
): Responses["premierLeague"] => ({
  data: [
    {
      kickoff: kickoff.replace("T", " "),
      kickoffTimezone: "GMT",
      period,
      resultType: "NormalResult",
      homeTeam: { name: "Manchester United", score: home },
      awayTeam: { name: opponent, score: away },
    },
  ],
});

const sportsDb = (
  strStatus: string,
  intHomeScore = 0,
  intAwayScore = 0,
): Responses["sportsDb"] => ({
  event: [
    {
      idLeague: "4328",
      strTimestamp: KICKOFF,
      strHomeTeam: "Manchester United",
      strAwayTeam: "Nottingham Forest",
      intHomeScore,
      intAwayScore,
      strStatus,
    },
  ],
});

const silent: Responses = {
  footballData: null,
  premierLeague: null,
  sportsDb: null,
};

const cases: ReadonlyArray<{
  name: string;
  responses: Partial<Responses>;
  verdict: "Yes" | "No" | "Waiting" | "Held";
}> = [
  {
    name: "a home win from football-data.org alone",
    responses: { footballData: footballData("FINISHED", 2, 1, "HOME_TEAM") },
    verdict: "Yes",
  },
  {
    name: "a draw from football-data.org alone",
    responses: { footballData: footballData("FINISHED", 0, 0, "DRAW") },
    verdict: "No",
  },
  {
    name: "a full time the other two share while football-data.org lags",
    responses: {
      footballData: footballData("TIMED"),
      premierLeague: premierLeague("FullTime", 1, 3),
      sportsDb: sportsDb("FT", 1, 3),
    },
    verdict: "No",
  },
  {
    name: "a full time only one of the other two has",
    responses: {
      footballData: footballData("TIMED"),
      premierLeague: premierLeague("FullTime", 1, 3),
      sportsDb: sportsDb("2H", 1, 3),
    },
    verdict: "Waiting",
  },
  {
    name: "a lead before the whistle",
    responses: {
      footballData: footballData("IN_PLAY", 2, 1, "HOME_TEAM"),
      premierLeague: premierLeague("SecondHalf", 2, 1),
      sportsDb: sportsDb("2H", 2, 1),
    },
    verdict: "Waiting",
  },
  {
    name: "a full time of another match",
    responses: {
      premierLeague: premierLeague("FullTime", 1, 3, KICKOFF, "Chelsea"),
      sportsDb: sportsDb("FT", 1, 3),
    },
    verdict: "Waiting",
  },
  {
    name: "different scores",
    responses: {
      footballData: footballData("FINISHED", 2, 1, "HOME_TEAM"),
      premierLeague: premierLeague("FullTime", 2, 2),
    },
    verdict: "Held",
  },
  {
    name: "a match football-data.org stopped",
    responses: {
      footballData: footballData("SUSPENDED"),
      premierLeague: premierLeague("FullTime", 1, 3),
      sportsDb: sportsDb("FT", 1, 3),
    },
    verdict: "Held",
  },
  {
    name: "a rescheduled kickoff",
    responses: {
      footballData: footballData(
        "FINISHED",
        2,
        1,
        "HOME_TEAM",
        POSTPONED_KICKOFF,
      ),
    },
    verdict: "Held",
  },
  {
    name: "a winner contradicting its score",
    responses: { footballData: footballData("FINISHED", 2, 1, "AWAY_TEAM") },
    verdict: "Held",
  },
];

const answer = Verdict.$match({
  Decided: ({ result }) => result,
  Waiting: ({ _tag }) => _tag,
  Held: ({ _tag }) => _tag,
});

it.each(cases)(
  "checks $name before committing the bond",
  ({ responses, verdict }) => {
    assert.strictEqual(
      answer(decide(fixture, { ...silent, ...responses })),
      verdict,
    );
  },
);

it.effect("rejects a full time whose score is blank", () =>
  Effect.gen(function* () {
    const blank = JSON.stringify(sportsDb("FT")).replaceAll(":0,", ':"",');

    const rejected = yield* Effect.flip(
      Schema.decodeEffect(Schema.fromJsonString(SportsDbEvents))(blank),
    );

    assert.strictEqual(rejected._tag, "SchemaError");
  }),
);
