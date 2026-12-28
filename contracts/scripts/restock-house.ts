import {
  buyLot,
  type Buyer,
  COST_LIMITS,
  holdings,
  LOT,
} from "@delfos/relayer/restock";
import { SetupFailed } from "@delfos/relayer/setup-failed";
import { Console, Effect, Schema } from "effect";

import btc from "../deployments/testnet-btc.json" with { type: "json" };
import { topUp } from "./house/top-up.ts";
import { InvalidRequest, reportFailure } from "./release-errors.ts";
import { SignerAlias, TESTNET_FLAGS } from "./release-schema.ts";
import { StellarCli } from "./stellar-cli.ts";

const ENOUGH_FOR_TWO_ROUNDS = "500";

const Request = Schema.Tuple([
  SignerAlias,
  Schema.String.check(Schema.isPattern(/^[1-9]\d{0,4}$/)).pipe(
    Schema.decodeTo(Schema.FiniteFromString),
  ),
]);

const house = btc.provider;

const main = Effect.gen(function* () {
  const [signer = "", dollars = ENOUGH_FOR_TWO_ROUNDS, ...rest] =
    process.argv.slice(2);

  const [alias, target] = yield* Schema.decodeUnknownEffect(Request)([
    signer,
    dollars,
    ...rest,
  ]).pipe(
    Effect.mapError(
      () =>
        new InvalidRequest({
          problem: "expected restock:house [dollars the house should hold]",
        }),
    ),
  );

  const stellar = yield* StellarCli;

  const address = yield* stellar.run(["keys", "address", alias]).pipe(
    Effect.mapError(
      () =>
        new InvalidRequest({
          problem: `this machine has no Stellar CLI key named ${alias}`,
        }),
    ),
  );

  if (address !== house)
    return yield* new InvalidRequest({
      problem: `${alias} is not the key of the house ${house}`,
    });

  const buyer: Buyer = {
    name: "house",
    address: house,
    sign: Effect.fn("signPurchase")(function* (envelope) {
      const signed = yield* stellar
        .run(
          ["tx", "sign", "--sign-with-key", alias, ...TESTNET_FLAGS],
          envelope,
        )
        .pipe(
          Effect.mapError(
            ({ message }) => new SetupFailed({ problem: message }),
          ),
        );

      yield* Console.log(
        `${alias} signed a purchase of $${LOT} in test USDC for at most ${COST_LIMITS.house.lot} test XLM.`,
      );

      return signed;
    }),
  };

  const report = Effect.gen(function* () {
    const held = yield* holdings("house", house);

    yield* Console.log(
      `The house holds $${held.dollars.toFixed(2)} in test USDC outside open pools and ${held.lumens.toFixed(2)} test XLM.`,
    );

    return held.dollars;
  });

  const purchase = Effect.gen(function* () {
    const transaction = yield* buyLot(buyer);

    yield* Console.log(
      `Bought $${LOT}: https://stellar.expert/explorer/testnet/tx/${transaction}`,
    );
  });

  const lots = yield* topUp(target, LOT, report, purchase);

  if (lots === 0)
    return yield* Console.log(`That covers $${target}, so nothing was bought.`);

  yield* report;
});

await Effect.runPromise(
  main.pipe(Effect.provide(StellarCli.layer), Effect.catch(reportFailure)),
);
