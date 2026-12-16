import { createServerFn } from "@tanstack/react-start";
import { Ledger } from "@delfos/account/ledger";
import { currentRound } from "@delfos/account/round";
import { Effect } from "effect";

export const findRound = createServerFn({ method: "GET" }).handler(() =>
  currentRound.pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout("12 seconds"),
    Effect.match({
      onFailure: (error) => ({ error: error._tag }),
      onSuccess: (round) => ({ round }),
    }),
    Effect.runPromise,
  ),
);
