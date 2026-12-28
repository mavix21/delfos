import { Config, Effect, Redacted, Schema } from "effect";
import { ChainUnavailable } from "../house/chain.ts";

const goal = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const team = Schema.Struct({
  shortName: Schema.NonEmptyString.check(Schema.isMaxLength(64)),
});

export const MatchId = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 4294967295 }),
);

export const Fixture = Schema.Struct({
  id: MatchId,
  home: Schema.NonEmptyString,
  away: Schema.NonEmptyString,
  kickoff: Schema.Int,
});

export type Fixture = typeof Fixture.Type;

const Match = Schema.Struct({
  competition: Schema.Struct({ code: Schema.Literal("PL") }),
  id: MatchId,
  utcDate: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\dZ$/),
    Schema.makeFilter((s: string) => Number.isFinite(Date.parse(s))),
  ),
  homeTeam: team,
  awayTeam: team,
  status: Schema.String,
  score: Schema.Struct({
    winner: Schema.NullOr(Schema.Literals(["HOME_TEAM", "AWAY_TEAM", "DRAW"])),
    fullTime: Schema.Struct({
      home: Schema.NullOr(goal),
      away: Schema.NullOr(goal),
    }),
  }),
});

export type Match = typeof Match.Type;

export const fixtureOf = ({ id, homeTeam, awayTeam, utcDate }: Match) => ({
  id,
  home: homeTeam.shortName,
  away: awayTeam.shortName,
  kickoff: Date.parse(utcDate) / 1000,
});

export const readJson = Effect.fn("readJson")(function* <S extends Schema.Top>(
  source: string,
  url: string,
  schema: S,
  headers: Readonly<Record<string, string>> = {},
) {
  const failed = new ChainUnavailable({ operation: `read ${source}` });

  const response = yield* Effect.tryPromise({
    try: async (signal) => {
      const result = await fetch(url, { signal, redirect: "error", headers });

      if (!result.ok) throw failed;

      return result.text();
    },
    catch: () => failed,
  }).pipe(Effect.timeout("15 seconds"));

  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
    response,
  );
});

const request = Effect.fn("footballData")(function* <S extends Schema.Top>(
  path: string,
  schema: S,
) {
  const token = yield* Config.Redacted("FOOTBALL_DATA_TOKEN");

  return yield* readJson(
    "football-data.org",
    "https://api.football-data.org/v4/" + path,
    schema,
    { "X-Auth-Token": Redacted.value(token) },
  );
});

export const readMatch = (id: number) =>
  request("matches/" + id, Match).pipe(
    Effect.filterOrFail(
      (match) => match.id === id,
      () => new ChainUnavailable({ operation: "match the fixture" }),
    ),
  );

const DAY = 86_400;

const dateOf = (time: number) =>
  new Date(time * 1000).toISOString().slice(0, 10);

export const datesAround = (from: number, until: number) => ({
  date: dateOf(from),
  nextDate: dateOf(until + DAY),
});

export const matchesBetween = (date: string, nextDate: string) =>
  request(
    "competitions/PL/matches?dateFrom=" + date + "&dateTo=" + nextDate,
    Schema.Struct({ matches: Schema.Array(Match) }),
  ).pipe(Effect.map(({ matches }) => matches));

export function fixtures(date: string) {
  const day = Date.parse(date) / 1000;

  return matchesBetween(date, dateOf(day + DAY)).pipe(
    Effect.map((matches) =>
      matches.flatMap((match) =>
        match.utcDate.startsWith(date) ? [fixtureOf(match)] : [],
      ),
    ),
  );
}
