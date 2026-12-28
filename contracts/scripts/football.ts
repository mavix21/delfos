import { Console, Effect, Layer, Schema } from "effect";
import { TestnetRpc } from "./btc/rpc.ts";
import { checkedMarket, list, listed } from "./football/chain.ts";
import { fixtures, fixtureOf, MatchId, readMatch } from "./football/feed.ts";
import { tendMatch } from "./football/keeper.ts";
import { HouseChain, SubmissionUnknown } from "./house/chain.ts";
import { ReleaseDrift } from "./house/listing.ts";
import { HouseAccount } from "./house/terms.ts";
import { announceSpending } from "./keeper/announce.ts";
import { Reports } from "./keeper/reports.ts";
import { InvalidRequest, reportFailure } from "./release-errors.ts";
import { SignerAlias } from "./release-schema.ts";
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

const main = Effect.gen(function* () {
  const request = yield* Schema.decodeUnknownEffect(Request)(
    process.argv.slice(2),
  );

  if (request[0] === "fixtures")
    return yield* Console.log(yield* fixtures(request[1]));
  const [, id, house, signer] = request;

  const task = Effect.gen(function* () {
    const { market, arbiter } = yield* checkedMarket(id);

    if (request[0] === "keep") {
      const watched = yield* tendMatch(market, { house, payer: request[3] });

      if (watched !== null) yield* (yield* Reports).publish(watched);

      return;
    }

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
      announceSpending.pipe(
        Layer.provide(HouseChain.cli(house)),
        Layer.provideMerge(Layer.merge(Reports.console, TestnetRpc.layer)),
        Layer.provideMerge(StellarCli.layer),
      ),
    ),
  );
});

await Effect.runPromise(main.pipe(Effect.catch(reportFailure)));
