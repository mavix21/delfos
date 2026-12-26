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

const sameFixture = Schema.toEquivalence(Fixture);

export function outcome(fixture: typeof Fixture.Type, match: Match) {
  const { home, away } = match.score.fullTime;

  if (
    match.status !== "FINISHED" ||
    !sameFixture(fixture, fixtureOf(match)) ||
    home === null ||
    away === null
  )
    return null;

  const winner =
    home > away ? "HOME_TEAM" : home === away ? "DRAW" : "AWAY_TEAM";

  if (match.score.winner !== winner) return null;

  return home > away ? "Yes" : "No";
}

const request = Effect.fn("footballData")(function* <S extends Schema.Top>(
  path: string,
  schema: S,
) {
  const token = yield* Config.Redacted("FOOTBALL_DATA_TOKEN");
  const failed = new ChainUnavailable({ operation: "read football-data.org" });

  const response = yield* Effect.tryPromise({
    try: async (signal) => {
      const result = await fetch("https://api.football-data.org/v4/" + path, {
        signal,
        redirect: "error",
        headers: { "X-Auth-Token": Redacted.value(token) },
      });

      if (!result.ok) throw failed;

      return result.text();
    },
    catch: () => failed,
  }).pipe(Effect.timeout("15 seconds"));

  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
    response,
  );
});

export const readMatch = (id: number) =>
  request("matches/" + id, Match).pipe(
    Effect.filterOrFail(
      (match) => match.id === id,
      () => new ChainUnavailable({ operation: "match the fixture" }),
    ),
  );

export function fixtures(date: string) {
  const until = new Date(Date.parse(date) + 86_400_000)
    .toISOString()
    .slice(0, 10);

  return request(
    "competitions/PL/matches?dateFrom=" + date + "&dateTo=" + until,
    Schema.Struct({ matches: Schema.Array(Match) }),
  ).pipe(
    Effect.map(({ matches }) =>
      matches.flatMap((match) =>
        match.utcDate.startsWith(date) ? [fixtureOf(match)] : [],
      ),
    ),
  );
}
