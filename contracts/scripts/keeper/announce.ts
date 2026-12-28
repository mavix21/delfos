import { Effect, Layer, Ref } from "effect";

import { HouseChain } from "../house/chain.ts";
import { spendingOf } from "../house/spending.ts";
import { Report, Reports } from "./reports.ts";

export const announceSpending = Layer.effect(
  HouseChain,
  Effect.gen(function* () {
    const chain = yield* HouseChain;
    const { publish } = yield* Reports;
    const feesSinceStart = yield* Ref.make(0);

    return HouseChain.of({
      ...chain,
      sign: (signer, envelope) =>
        Effect.gen(function* () {
          const spending = yield* spendingOf(envelope);
          const signed = yield* chain.sign(signer, envelope);
          const { transaction } = signed;

          yield* publish(Report.Signed({ signer, ...spending, transaction }));

          return signed;
        }),
      submit: (signed) => {
        const { transaction } = signed;

        const announceCharge = Effect.gen(function* () {
          const charge = yield* chain
            .charge(transaction)
            .pipe(Effect.orElseSucceed(() => null));

          if (charge === null)
            return yield* publish(Report.Unconfirmed({ transaction }));

          const total = yield* Ref.updateAndGet(
            feesSinceStart,
            (fees) => fees + charge.fee,
          );

          yield* publish(
            Report.Charged({ transaction, ...charge, fees_since_start: total }),
          );
        });

        return chain.submit(signed).pipe(
          Effect.tap(() => announceCharge),
          Effect.tapError(() => announceCharge),
          Effect.onInterrupt(() =>
            publish(Report.Unconfirmed({ transaction })),
          ),
        );
      },
    });
  }),
);
