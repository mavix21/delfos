import { Ledger } from "@delfos/account/ledger";
import { lastTradedRound, marketResult } from "@delfos/account/round";
import type { TradeOrder } from "@delfos/account/trade";
import { Effect } from "effect";

import { reached } from "./offer";
import type { Settled } from "./settlement";

type Contract = TradeOrder["market"];

const TIME_LIMIT = "30 seconds";

export const readResult = (market: Contract) =>
  marketResult(market).pipe(
    Effect.provide(Ledger.testnet),
    Effect.timeout(TIME_LIMIT),
    Effect.runPromise,
  );

export const readLastRound = (
  account: Contract,
  open: Contract | null,
  settled: Settled | undefined,
) =>
  reached(settled?.ledger ?? 0).pipe(
    Effect.andThen(lastTradedRound(account, open)),
    Effect.provide(Ledger.testnet),
    Effect.timeout(TIME_LIMIT),
    Effect.runPromise,
  );
