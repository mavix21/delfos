import { Console, Effect, Layer, Schema } from "effect";
import btc from "../deployments/testnet-btc.json" with { type: "json" };
import { TestnetRpc } from "./btc/rpc.ts";
import {
  checkedMarket,
  finish,
  list,
  listed,
  listing,
  propose,
  receipt,
  resolver,
} from "./football/chain.ts";
import {
  fixtures,
  fixtureOf,
  MatchId,
  outcome,
  readMatch,
} from "./football/feed.ts";
import { HouseChain, SubmissionUnknown } from "./house/chain.ts";
import { HouseAccount } from "./house/terms.ts";
import { ReleaseDrift } from "./house/listing.ts";
import { send } from "./keeper/errand.ts";
import { Reports } from "./keeper/reports.ts";
import { findClaims, payWinner, returnPool } from "./keeper/rounds.ts";
import { InvalidRequest } from "./release-errors.ts";
import { type ContractId, SignerAlias } from "./release-schema.ts";
import { StellarCli } from "./stellar-cli.ts";

const matchId = Schema.FiniteFromString.pipe(Schema.decodeTo(MatchId));

const Request = Schema.Union([
  Schema.Tuple([
    Schema.Literal("fixtures"),
    Schema.String.check(
      Schema.isPattern(/^\d{4}-\d\d-\d\d$/),
      Schema.makeFilter((date: string) => Number.isFinite(Date.parse(date))),
    ),
  ]),
  Schema.Tuple([Schema.Literal("list"), matchId, SignerAlias, HouseAccount]),
  Schema.Tuple([Schema.Literal("keep"), matchId, SignerAlias, SignerAlias]),
]);

const keep = Effect.fn("keepMatch")(function* (
  market: ContractId,
  house: string,
  payer: string,
) {
  const chain = yield* HouseChain;
  const { finality } = yield* chain.state(market);

  if (finality !== "Open") {
    const { start } = yield* listing(market);
    const round = { market, start, result: finality };

    for (const claim of yield* findClaims(round))
      yield* payWinner(payer, claim);
    yield* returnPool(payer, round);

    const transaction = yield* send(payer, {
      contract: resolver,
      call: ["claim", "--market", market, "--owner", btc.provider],
      args: [{ address: market }, { address: btc.provider }],
    }).pipe(
      Effect.catchTag("CallRefused", (error) =>
        error.code === 406 ? Effect.void : Effect.fail(error),
      ),
    );

    if (transaction && (yield* chain.status(transaction)) !== "success")
      return yield* new SubmissionUnknown({ transaction });

    return yield* Console.log({ market, finality });
  }

  const { rules, claim, finished } = yield* receipt(market);
  const { closeTime: now } = yield* (yield* TestnetRpc).latestLedger;

  if (
    now >= rules.deadline ||
    (claim !== "Awaiting" && "Proposed" in claim && now >= claim.Proposed.until)
  ) {
    const transaction = yield* send(payer, {
      contract: resolver,
      call: ["resolve", "--market", market],
      args: [{ address: market }],
    });

    if ((yield* chain.state(market)).finality === "Open")
      return yield* new SubmissionUnknown({ transaction });

    return yield* Console.log({ market, transaction });
  }

  if (
    claim !== "Awaiting" ||
    now < rules.fixture.kickoff + 5400 ||
    now >= rules.deadline - rules.window
  )
    return;
  const result = outcome(rules.fixture, yield* readMatch(rules.fixture.id));

  if (result === null) return;

  if (finished === null) yield* finish(house, market);
  const transaction = yield* propose(house, market, result);

  if ((yield* receipt(market)).claim === "Awaiting")
    return yield* new SubmissionUnknown({ transaction });
  yield* Console.log({ market, result, transaction });
});

const main = Effect.gen(function* () {
  const request = yield* Schema.decodeUnknownEffect(Request)(
    process.argv.slice(2),
  );

  if (request[0] === "fixtures")
    return yield* Console.log(yield* fixtures(request[1]));
  const [command, id, house, signer] = request;

  const task = Effect.gen(function* () {
    const { market, arbiter } = yield* checkedMarket(id);

    if (command === "keep") return yield* keep(market, house, signer);

    if (arbiter !== signer)
      return yield* new ReleaseDrift({ field: "arbiter" });
    const match = yield* readMatch(id);

    if (match.status !== "TIMED")
      return yield* new InvalidRequest({ problem: "Kickoff is not confirmed" });
    const transaction = yield* list(house, market, fixtureOf(match));

    if (!(yield* listed(market)))
      return yield* new SubmissionUnknown({ transaction });
    yield* Console.log({ market, transaction });
  });

  yield* task.pipe(
    Effect.provide(
      Layer.mergeAll(
        HouseChain.cli(house),
        TestnetRpc.layer,
        Reports.stdout,
      ).pipe(Layer.provideMerge(StellarCli.layer)),
    ),
  );
});

await Effect.runPromise(
  main.pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        yield* Console.error(error._tag);
        process.exitCode = 1;
      }),
    ),
  ),
);
