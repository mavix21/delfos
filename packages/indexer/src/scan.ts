import { RPC_URL } from "@delfos/account/ledger";
import { RESOLVER } from "@delfos/account/round";
import { BTC_FACTORY } from "@delfos/account/trade";
import { nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { Effect, Schema } from "effect";

const server = new rpc.Server(RPC_URL);
const limit = 1000;

const topic = (name: string) =>
  nativeToScVal(name, { type: "symbol" }).toXdr("base64");

const accounts = (...names: string[]) =>
  names.map((name) => [topic(name), "*"]);

const filters: rpc.Api.EventFilter[] = [
  { type: "contract", contractIds: [BTC_FACTORY] },
  { type: "contract", contractIds: [RESOLVER], topics: accounts("finalized") },
  {
    type: "contract",
    topics: accounts("seeded", "bought", "sold", "split", "merge"),
  },
  {
    type: "contract",
    topics: [...accounts("redeemed", "pool_redeemed"), [topic("resolved")]],
  },
];

const Range = Schema.Struct({
  oldestLedger: Schema.Int,
  latestLedger: Schema.Int,
});

export class HistoryGap extends Schema.TaggedError<
  HistoryGap,
  { readonly brand: unique symbol }
>()("HistoryGap", {
  next: Schema.Int,
  oldest: Schema.Int,
}) {}

export class ScanFailed extends Schema.TaggedError<
  ScanFailed,
  { readonly brand: unique symbol }
>()("ScanFailed", {
  start: Schema.Int,
}) {}

export const retained = Effect.tryPromise({
  try: () => server.getHealth(),
  catch: () => new ScanFailed({ start: 0 }),
}).pipe(Effect.flatMap(Schema.decodeEffect(Range)));

export const scan = Effect.fn("scan")(function* (
  start: number,
  through: number,
) {
  const found: rpc.Api.EventResponse[] = [];
  let cursor: string | undefined;

  while (true) {
    const page: rpc.Api.GetEventsResponse = yield* Effect.tryPromise({
      try: () =>
        server.getEvents(
          cursor === undefined
            ? { filters, limit, startLedger: start, endLedger: through + 1 }
            : { filters, limit, cursor },
        ),
      catch: () => new ScanFailed({ start }),
    });

    const range = yield* Schema.decodeEffect(Range)(page);

    if (
      range.latestLedger < through ||
      range.oldestLedger > start ||
      page.cursor === cursor
    )
      return yield* new ScanFailed({ start });

    for (const event of page.events) {
      if (event.ledger > through) return found;

      if (event.type === "contract" && event.inSuccessfulContractCall !== false)
        found.push(event);
    }

    if (page.events.length < limit) return found;

    cursor = yield* Schema.decodeEffect(Schema.NonEmptyString)(page.cursor);
  }
});
