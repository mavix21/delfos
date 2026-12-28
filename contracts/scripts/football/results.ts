import { Data, Effect, Schema } from "effect";

import {
  datesAround,
  Fixture,
  fixtureOf,
  type Match,
  readJson,
  readMatch,
} from "./feed.ts";

type Reading = Data.TaggedEnum<{
  FullTime: { readonly home: number; readonly away: number };
  Unfinished: { readonly status: string };
  Unexpected: { readonly problem: string };
  Unanswered: {};
}>;

const Reading = Data.taggedEnum<Reading>();

export type Verdict = Data.TaggedEnum<{
  Decided: { readonly result: "Yes" | "No"; readonly seen: string };
  Waiting: { readonly seen: string };
  Held: { readonly seen: string };
}>;

export const Verdict = Data.taggedEnum<Verdict>();

const Goals = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const PremierLeagueSide = Schema.Struct({
  name: Schema.String,
  score: Schema.optionalKey(Goals),
});

const PremierLeagueMatches = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      kickoff: Schema.String.check(
        Schema.isPattern(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/),
      ),
      kickoffTimezone: Schema.Literals(["GMT", "BST"]),
      period: Schema.String,
      resultType: Schema.optionalKey(Schema.String),
      homeTeam: PremierLeagueSide,
      awayTeam: PremierLeagueSide,
    }),
  ),
});

const SportsDbGoals = Schema.NullOr(
  Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
    Schema.decodeTo(Schema.FiniteFromString.pipe(Schema.decodeTo(Goals))),
  ),
);

export const SportsDbEvents = Schema.Struct({
  event: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        idLeague: Schema.String,
        strTimestamp: Schema.String.check(
          Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/),
        ),
        strHomeTeam: Schema.String,
        strAwayTeam: Schema.String,
        intHomeScore: SportsDbGoals,
        intAwayScore: SportsDbGoals,
        strStatus: Schema.String,
      }),
    ),
  ),
});

export interface Responses {
  readonly footballData: Match | null;
  readonly premierLeague: typeof PremierLeagueMatches.Type | null;
  readonly sportsDb: typeof SportsDbEvents.Type | null;
}

const CLUB_NAMES = new Map([
  ["Arsenal", "Arsenal"],
  ["Aston Villa", "Aston Villa"],
  ["Bournemouth", "Bournemouth"],
  ["Brentford", "Brentford"],
  ["Brighton Hove", "Brighton and Hove Albion"],
  ["Chelsea", "Chelsea"],
  ["Coventry City", "Coventry City"],
  ["Crystal Palace", "Crystal Palace"],
  ["Everton", "Everton"],
  ["Fulham", "Fulham"],
  ["Hull City", "Hull City"],
  ["Ipswich Town", "Ipswich Town"],
  ["Leeds United", "Leeds United"],
  ["Liverpool", "Liverpool"],
  ["Man City", "Manchester City"],
  ["Man United", "Manchester United"],
  ["Newcastle", "Newcastle United"],
  ["Nottingham", "Nottingham Forest"],
  ["Sunderland", "Sunderland"],
  ["Tottenham", "Tottenham Hotspur"],
]);

const SPORTS_DB_PREMIER_LEAGUE = "4328";

const UNPLAYED = {
  footballData: new Set(["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED"]),
  premierLeague: new Set(["PreMatch", "FirstHalf", "HalfTime", "SecondHalf"]),
  sportsDb: new Set(["NS", "1H", "HT", "2H"]),
};

const sameFixture = Schema.toEquivalence(Fixture);

const seconds = (date: string) => Date.parse(date) / 1000;

const anotherKickoff = Reading.Unexpected({ problem: "another kickoff" });

function readFootballData(fixture: Fixture, match: Match): Reading {
  const { status, score } = match;
  const { home, away } = score.fullTime;

  if (!sameFixture(fixture, fixtureOf(match)))
    return Reading.Unexpected({ problem: "another kickoff or team" });

  if (UNPLAYED.footballData.has(status)) return Reading.Unfinished({ status });

  if (status !== "FINISHED" || home === null || away === null)
    return Reading.Unexpected({ problem: status });

  const winner =
    home > away ? "HOME_TEAM" : home === away ? "DRAW" : "AWAY_TEAM";

  return score.winner === winner
    ? Reading.FullTime({ home, away })
    : Reading.Unexpected({ problem: "a winner against its own score" });
}

function readPremierLeague(
  { home, away, kickoff }: Fixture,
  { data }: typeof PremierLeagueMatches.Type,
): Reading {
  const match = data.find(
    ({ homeTeam, awayTeam }) =>
      homeTeam.name === CLUB_NAMES.get(home) &&
      awayTeam.name === CLUB_NAMES.get(away),
  );

  if (match === undefined) return Reading.Unanswered();

  const { period, resultType = "", homeTeam, awayTeam } = match;
  const offset = match.kickoffTimezone === "BST" ? "+01:00" : "Z";

  if (seconds(match.kickoff.replace(" ", "T") + offset) !== kickoff)
    return anotherKickoff;

  if (UNPLAYED.premierLeague.has(period))
    return Reading.Unfinished({ status: period });

  return period === "FullTime" &&
    resultType === "NormalResult" &&
    homeTeam.score !== undefined &&
    awayTeam.score !== undefined
    ? Reading.FullTime({ home: homeTeam.score, away: awayTeam.score })
    : Reading.Unexpected({ problem: `${period} ${resultType}` });
}

function readSportsDb(
  { home, away, kickoff }: Fixture,
  { event }: typeof SportsDbEvents.Type,
): Reading {
  const match = event?.find(
    ({ idLeague, strHomeTeam, strAwayTeam }) =>
      idLeague === SPORTS_DB_PREMIER_LEAGUE &&
      strHomeTeam === CLUB_NAMES.get(home) &&
      strAwayTeam === CLUB_NAMES.get(away),
  );

  if (match === undefined) return Reading.Unanswered();

  const { strTimestamp, strStatus, intHomeScore, intAwayScore } = match;

  if (seconds(strTimestamp + "Z") !== kickoff) return anotherKickoff;

  if (UNPLAYED.sportsDb.has(strStatus))
    return Reading.Unfinished({ status: strStatus });

  return strStatus === "FT" && intHomeScore !== null && intAwayScore !== null
    ? Reading.FullTime({ home: intHomeScore, away: intAwayScore })
    : Reading.Unexpected({ problem: strStatus });
}

const describe = Reading.$match({
  FullTime: ({ home, away }) => `full time ${home}-${away}`,
  Unfinished: ({ status }) => status,
  Unexpected: ({ problem }) => problem,
  Unanswered: () => "no answer",
});

export function decide(
  fixture: Fixture,
  { footballData, premierLeague, sportsDb }: Responses,
): Verdict {
  const silent = Reading.Unanswered();

  const first =
    footballData === null ? silent : readFootballData(fixture, footballData);

  const second =
    premierLeague === null ? silent : readPremierLeague(fixture, premierLeague);

  const third = sportsDb === null ? silent : readSportsDb(fixture, sportsDb);
  const readings = [first, second, third];

  const seen = [
    `football-data.org says ${describe(first)}`,
    `the Premier League says ${describe(second)}`,
    `TheSportsDB says ${describe(third)}`,
  ].join(", ");

  const scores = readings.filter(Reading.$is("FullTime"));
  const [score] = scores;

  if (
    readings.some(Reading.$is("Unexpected")) ||
    scores.some(({ home, away }) => home !== score?.home || away !== score.away)
  )
    return Verdict.Held({ seen });

  if (
    score === undefined ||
    (scores.length < 2 && !Reading.$is("FullTime")(first))
  )
    return Verdict.Waiting({ seen });

  return Verdict.Decided({
    result: score.home > score.away ? "Yes" : "No",
    seen,
  });
}

export function kickoffProblem(
  match: Match,
  premierLeague: typeof PremierLeagueMatches.Type,
) {
  if (match.status !== "TIMED")
    return `football-data.org says ${match.status}, not a confirmed kickoff`;

  const second = readPremierLeague(fixtureOf(match), premierLeague);

  return Reading.$is("Unfinished")(second) && second.status === "PreMatch"
    ? null
    : `the Premier League says ${describe(second)}`;
}

const orSilence = Effect.orElseSucceed(() => null);

export const premierLeagueMatches = (date: string, nextDate: string) =>
  readJson(
    "the Premier League",
    `https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v2/matches?competition=8&_limit=50&kickoff%3E=${date}&kickoff%3C=${nextDate}`,
    PremierLeagueMatches,
  );

const sportsDbEvents = ({ home, away }: Fixture, date: string) => {
  const [homeClub, awayClub] = [CLUB_NAMES.get(home), CLUB_NAMES.get(away)];

  if (homeClub === undefined || awayClub === undefined)
    return Effect.succeed(null);

  const name = `${homeClub}_vs_${awayClub}`;

  return readJson(
    "TheSportsDB",
    `https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${name.replaceAll(" ", "_")}&d=${date}`,
    SportsDbEvents,
  );
};

export const readVerdict = Effect.fn("readVerdict")(function* (
  fixture: Fixture,
) {
  const { date, nextDate } = datesAround(fixture.kickoff, fixture.kickoff);

  const responses = yield* Effect.all(
    {
      footballData: orSilence(readMatch(fixture.id)),
      premierLeague: orSilence(premierLeagueMatches(date, nextDate)),
      sportsDb: orSilence(sportsDbEvents(fixture, date)),
    },
    { concurrency: "unbounded" },
  );

  return decide(fixture, responses);
});
