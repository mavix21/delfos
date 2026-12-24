import { Effect, type Schema } from "effect";

import { HouseChain, type Invocation } from "../house/chain.ts";
import { approveCall } from "../house/envelope.ts";
import type { ContractId } from "../release-schema.ts";

const CONFIRMATION_LIMIT = "20 seconds";

export interface Errand {
  readonly contract: ContractId;
  readonly call: Invocation["call"];
  readonly args: ReadonlyArray<Schema.Json>;
}

export const send = Effect.fn("send")(function* (
  payer: string,
  { contract, call, args }: Errand,
) {
  const chain = yield* HouseChain;
  const envelope = yield* chain.prepare({ contract, signer: payer, call });

  yield* approveCall({ contract, name: call[0], args, auth: [] }, envelope);

  const signed = yield* chain.sign(payer, envelope);

  yield* chain
    .submit(signed)
    .pipe(Effect.timeout(CONFIRMATION_LIMIT), Effect.ignore);

  return signed.transaction;
});
