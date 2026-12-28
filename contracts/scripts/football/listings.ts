import { Data, Effect } from "effect";

import btc from "../../deployments/testnet-btc.json" with { type: "json" };
import { TestnetRpc } from "../btc/rpc.ts";
import { HouseChain } from "../house/chain.ts";
import { fixtureMarket } from "../house/identity.ts";
import { secondsUntilClear } from "../house/openings.ts";
import { BTC_SEED, ROUND_LENGTH } from "../house/terms.ts";
import { dollars, Report, Reports, retryable } from "../keeper/reports.ts";
import { ContractId } from "../release-schema.ts";
import {
  checkedMarket,
  factory,
  list,
  listed,
  MATCH_BOND,
  MATCH_SEED,
} from "./chain.ts";
import {
  datesAround,
  type Fixture,
  fixtureOf,
  type Match,
  matchesBetween,
} from "./feed.ts";
import {
  kickoffProblem,
  premierLeagueMatches,
  type Responses,
} from "./results.ts";

const HORIZON = 48 * 3600;
export const MOST_UNRESOLVED = 3;
const KEPT_FOR_ROUNDS = 2n * BTC_SEED;
const LISTING_SECONDS = 120;

const FUNDS_FOR_ALL =
  KEPT_FOR_ROUNDS + BigInt(MOST_UNRESOLVED) * (MATCH_SEED + MATCH_BOND);

export interface Outlook {
  readonly now: number;
  readonly matches: ReadonlyArray<Match>;
  readonly premierLeague: NonNullable<Responses["premierLeague"]>;
  readonly unresolved: number;
  readonly funds: bigint;
}

export type Choice = Data.TaggedEnum<{
  List: { readonly fixture: Fixture };
  Unconfirmed: { readonly fixture: Fixture; readonly problem: string };
  Full: { readonly fixture: Fixture };
  Unfunded: { readonly fixture: Fixture };
}>;

export const Choice = Data.taggedEnum<Choice>();

const reasonNotListed = Choice.$match({
  List: () => null,
  Unconfirmed: ({ problem }) => problem,
  Full: () => `${MOST_UNRESOLVED} matches are already waiting for a result`,
  Unfunded: () =>
    `the house must keep ${dollars(KEPT_FOR_ROUNDS)} for BTC rounds; \`bun run restock:house ${FUNDS_FOR_ALL / 10_000_000n}\` covers ${MOST_UNRESOLVED} matches`,
});

export function chooseMatches({
  now,
  matches,
  premierLeague,
  unresolved,
  funds,
}: Outlook): ReadonlyArray<Choice> {
  const choices: Array<Choice> = [];

  const upcoming = matches
    .map((match) => ({ match, fixture: fixtureOf(match) }))
    .filter(
      ({ fixture: { kickoff } }) =>
        kickoff > now + LISTING_SECONDS && kickoff <= now + HORIZON,
    )
    .toSorted(
      ({ fixture: one }, { fixture: other }) =>
        one.kickoff - other.kickoff || one.id - other.id,
    );

  const deposits = BigInt(unresolved + 1) * MATCH_BOND;
  const isFunded = funds >= KEPT_FOR_ROUNDS + MATCH_SEED + deposits;

  for (const { match, fixture } of upcoming) {
    const problem = kickoffProblem(match, premierLeague);

    if (problem !== null) {
      choices.push(Choice.Unconfirmed({ fixture, problem }));
      continue;
    }

    if (unresolved >= MOST_UNRESOLVED) choices.push(Choice.Full({ fixture }));
    else if (isFunded) choices.push(Choice.List({ fixture }));
    else choices.push(Choice.Unfunded({ fixture }));

    break;
  }

  return choices;
}

const fundsWithOpenRounds = Effect.fn("fundsWithOpenRounds")(function* (
  now: number,
) {
  const chain = yield* HouseChain;
  const current = now - (now % ROUND_LENGTH);
  let funds = 0n;

  for (const start of [current - ROUND_LENGTH, current]) {
    const round = yield* chain.marketAt(ContractId.make(btc.factory), start);

    if (round !== null && (yield* chain.isPoolFunded(round))) funds += BTC_SEED;
  }

  return (
    funds + (yield* chain.balance(ContractId.make(btc.usdc), btc.provider))
  );
});

const isUnresolved = Effect.fn("isUnresolved")(function* (market: ContractId) {
  return (yield* (yield* HouseChain).state(market)).finality === "Open";
});

export interface KnownMatches {
  readonly unsettled: () => ReadonlyArray<ContractId>;
  has(market: ContractId): boolean;
  add(market: ContractId): void;
}

export const listMatches = Effect.fn("listMatches")(function* <
  E extends { readonly message: string },
  R,
>(house: string, known: KnownMatches, findListed: Effect.Effect<void, E, R>) {
  const attempt = retryable();
  const { publish } = yield* Reports;
  const reasons = new Map<number, string>();

  const marketOf = ({ id }: Pick<Fixture, "id">) =>
    ContractId.make(fixtureMarket(factory, id));

  const open = Effect.fn("openMatch")(function* (fixture: Fixture) {
    const { market } = yield* checkedMarket(fixture.id);
    const match = `${fixture.home} vs ${fixture.away}`;

    if (!(yield* listed(market))) {
      const transaction = yield* list(house, market, fixture);

      yield* publish(
        Report.MatchListed({
          match,
          market,
          kickoff: fixture.kickoff,
          transaction,
        }),
      );
    }

    known.add(market);
  });

  const look = Effect.gen(function* () {
    yield* findListed;
    const { closeTime: now } = yield* (yield* TestnetRpc).latestLedger;
    const { date, nextDate } = datesAround(now, now + HORIZON);

    const { matches, premierLeague } = yield* Effect.all(
      {
        matches: matchesBetween(date, nextDate),
        premierLeague: premierLeagueMatches(date, nextDate),
      },
      { concurrency: "unbounded" },
    );

    const choices = chooseMatches({
      now,
      matches: matches.filter((match) => !known.has(marketOf(match))),
      premierLeague,
      unresolved: (yield* Effect.filter(known.unsettled(), isUnresolved))
        .length,
      funds: yield* fundsWithOpenRounds(now),
    });

    for (const choice of choices) {
      const { fixture } = choice;
      const reason = reasonNotListed(choice);

      if (reason === null) {
        yield* open(fixture);
      } else if (reasons.get(fixture.id) !== reason) {
        reasons.set(fixture.id, reason);

        yield* publish(
          Report.MatchNotListed({
            match: `${fixture.home} vs ${fixture.away}`,
            reason,
          }),
        );
      }
    }
  });

  const turn = Effect.gen(function* () {
    yield* Effect.sleep(`${yield* secondsUntilClear(LISTING_SECONDS)} seconds`);
    yield* attempt("list upcoming matches", look, `${LISTING_SECONDS} seconds`);
    yield* Effect.sleep(`${LISTING_SECONDS} seconds`);
  });

  return yield* Effect.forever(turn);
});
