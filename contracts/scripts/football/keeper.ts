import { Effect, Schema } from "effect";

import btc from "../../deployments/testnet-btc.json" with { type: "json" };
import { TestnetRpc } from "../btc/rpc.ts";
import { HouseChain, SubmissionUnknown } from "../house/chain.ts";
import type { Signers } from "../keeper/keeper.ts";
import { send } from "../keeper/errand.ts";
import { Report, Reports, retryable, dayAndTime } from "../keeper/reports.ts";
import { findClaims, payWinner, returnPool } from "../keeper/rounds.ts";
import { ContractId } from "../release-schema.ts";
import {
  factory,
  finish,
  listing,
  propose,
  receipt,
  resolver,
  verifyEventCode,
} from "./chain.ts";
import { listMatches } from "./listings.ts";
import { readVerdict, Verdict } from "./results.ts";

const POLL = "1 minute";
const MATCH_LIMIT = "2 minutes";
const EARLIEST_FINISH = 5400;
const NO_BOND = 406;

const MatchListed = Schema.Tuple([
  Schema.Struct({ symbol: Schema.Literal("listed") }),
  Schema.Struct({ address: ContractId }),
  Schema.Struct({ u64: Schema.String }),
]);

const isMatchListed = Schema.is(MatchListed);

const payOut = Effect.fn("payOut")(function* (
  market: ContractId,
  result: "Yes" | "No" | "Void",
  payer: string,
) {
  const chain = yield* HouseChain;
  const { start } = yield* listing(market);
  const resolved = { market, start, result };

  for (const claim of yield* findClaims(resolved))
    yield* payWinner(payer, claim);
  yield* returnPool(payer, resolved);

  const transaction = yield* send(payer, {
    contract: resolver,
    call: ["claim", "--market", market, "--owner", btc.provider],
    args: [{ address: market }, { address: btc.provider }],
  }).pipe(
    Effect.catchTag("CallRefused", (error) =>
      error.code === NO_BOND ? Effect.succeed(null) : Effect.fail(error),
    ),
  );

  if (transaction === null) return;

  if ((yield* chain.status(transaction)) !== "success")
    return yield* new SubmissionUnknown({ transaction });

  yield* (yield* Reports).publish(Report.BondReturned({ market, transaction }));
});

const finalize = Effect.fn("finalize")(function* (
  match: string,
  market: ContractId,
  payer: string,
) {
  const transaction = yield* send(payer, {
    contract: resolver,
    call: ["resolve", "--market", market],
    args: [{ address: market }],
  });

  const { finality } = yield* (yield* HouseChain).state(market);

  if (finality === "Open") return yield* new SubmissionUnknown({ transaction });

  yield* (yield* Reports).publish(
    Report.Finalized({ match, market, result: finality, transaction }),
  );

  yield* payOut(market, finality, payer);
});

export const tendMatch = Effect.fn("tendMatch")(function* (
  market: ContractId,
  { house, payer }: Signers,
) {
  const { finality } = yield* (yield* HouseChain).state(market);

  if (finality !== "Open") {
    yield* payOut(market, finality, payer);

    return null;
  }

  const { rules, claim, finished } = yield* receipt(market);
  const { closeTime: now } = yield* (yield* TestnetRpc).latestLedger;
  const { fixture, deadline, window } = rules;
  const match = `${fixture.home} vs ${fixture.away}`;

  const watched = (note: string) =>
    Report.MatchWatched({ match, market, note });

  const isUnchallenged =
    claim !== "Awaiting" && "Proposed" in claim && now >= claim.Proposed.until;

  if (now >= deadline || isUnchallenged) {
    yield* finalize(match, market, payer);

    return null;
  }

  const voidsAt = dayAndTime(deadline);

  if (claim !== "Awaiting")
    return watched(
      "Proposed" in claim
        ? `the reported result is final at ${dayAndTime(claim.Proposed.until)} unless someone challenges it`
        : `challenged, so the arbiter decides before ${voidsAt}`,
    );

  if (now < fixture.kickoff)
    return watched(
      `open for trading until kickoff, ${dayAndTime(fixture.kickoff)}`,
    );

  if (now < fixture.kickoff + EARLIEST_FINISH)
    return watched(
      `started; its result can be reported from ${dayAndTime(fixture.kickoff + EARLIEST_FINISH)}`,
    );

  if (now >= deadline - window)
    return watched(`no result was reported in time, so it voids at ${voidsAt}`);

  const verdict = yield* readVerdict(fixture);

  if (Verdict.$is("Waiting")(verdict))
    return watched(`waiting for the final score; ${verdict.seen}`);

  if (Verdict.$is("Held")(verdict))
    return watched(`not reported, the sources conflict; ${verdict.seen}`);

  const { result, seen } = verdict;

  yield* verifyEventCode;

  if (finished === null) yield* finish(house, market);
  const transaction = yield* propose(house, market, result);

  if ((yield* receipt(market)).claim === "Awaiting")
    return yield* new SubmissionUnknown({ transaction });

  yield* (yield* Reports).publish(
    Report.Proposed({ match, market, result, seen, transaction }),
  );

  return watched(
    `${result} was reported with a deposit; anyone has ${window / 60} minutes to challenge it`,
  );
});

export const keepMatches = Effect.fn("keepMatches")(function* (
  signers: Signers,
  listsMatches: boolean,
) {
  const attempt = retryable();
  const { publish } = yield* Reports;
  const found = new Set<ContractId>();
  const tracked = new Map<ContractId, string | null>();
  let searchedThrough = 0;

  const track = (market: ContractId) => {
    if (found.has(market)) return;

    found.add(market);
    tracked.set(market, null);
  };

  const findListed = Effect.gen(function* () {
    const rpc = yield* TestnetRpc;

    const { closeTime } = yield* rpc.latestLedger;

    for (const { topicJson } of yield* rpc.eventsSince(
      factory,
      searchedThrough,
    )) {
      if (!isMatchListed(topicJson)) continue;

      const [, { address: market }] = topicJson;

      track(market);
    }

    searchedThrough = closeTime;
  });

  const tend = Effect.fn("tend")(function* (market: ContractId) {
    const watched = yield* tendMatch(market, signers);

    if (watched === null) return tracked.delete(market);

    if (tracked.get(market) !== watched.note) yield* publish(watched);

    return tracked.set(market, watched.note);
  });

  const pass = Effect.gen(function* () {
    yield* attempt("find listed matches", findListed, MATCH_LIMIT);

    for (const market of tracked.keys())
      yield* attempt(`tend the match ${market}`, tend(market), MATCH_LIMIT);

    yield* Effect.sleep(POLL);
  });

  const listing = listMatches(
    signers.house,
    {
      unsettled: () => [...tracked.keys()],
      has: (market) => found.has(market),
      add: track,
    },
    findListed,
  );

  return yield* Effect.all(
    [Effect.forever(pass), listsMatches ? listing : Effect.void],
    { concurrency: "unbounded", discard: true },
  );
});
