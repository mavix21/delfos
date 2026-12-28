import { isDeepStrictEqual } from "node:util";

import { Context, Data, Effect, Schema } from "effect";

import { readBytes } from "../release-files.ts";
import type { ContractId } from "../release-schema.ts";
import {
  HouseChain,
  type SignedTransaction,
  type TransactionStatus,
} from "./chain.ts";
import { approve } from "./envelope.ts";
import { Attempts, type Attempt } from "./journal.ts";
import {
  OPENING_WINDOW,
  Release,
  ROUND_LENGTH,
  roundOf,
  type ListingRequest,
  type Round,
} from "./terms.ts";
import { inTurn } from "./turns.ts";

const CAPTURE_POLL = "3 seconds";

export class EventMarketsUnsupported extends Schema.TaggedError<EventMarketsUnsupported>()(
  "EventMarketsUnsupported",
  {},
) {
  override get message() {
    return "Use bun run football list for event markets";
  }
}

export class ReleaseDrift extends Schema.TaggedError<ReleaseDrift>()(
  "ReleaseDrift",
  {
    field: Schema.String,
  },
) {
  override get message() {
    return `The deployed release does not match its manifest: ${this.field} differs`;
  }
}

export class ListingConflict extends Schema.TaggedError<ListingConflict>()(
  "ListingConflict",
  { start: Schema.Int, market: Schema.String },
) {
  override get message() {
    return `The round at ${this.start} is registered to ${this.market} with other terms`;
  }
}

export class InvalidRelease extends Schema.TaggedError<InvalidRelease>()(
  "InvalidRelease",
  { path: Schema.String },
) {
  override get message() {
    return `${this.path} is not a BTC release manifest`;
  }
}

export class ListingAllowed extends Context.Service<
  ListingAllowed,
  Effect.Effect<boolean>
>()("@delfos/contracts/ListingAllowed") {}

const listingAllowed = Effect.flatten(ListingAllowed);

export type SkipReason =
  | "paused"
  | "window_closed"
  | "no_opening"
  | "divergent_opening"
  | "unfunded";

export type ListingOutcome = Data.TaggedEnum<{
  Listed: { readonly market: ContractId; readonly transaction: string };
  AlreadyListed: { readonly market: ContractId };
  Pending: { readonly transaction: string };
  Failed: { readonly transaction: string };
  Skipped: { readonly reason: SkipReason };
}>;

export const ListingOutcome = Data.taggedEnum<ListingOutcome>();

const skipped = (reason: SkipReason) => ListingOutcome.Skipped({ reason });

const readRelease = Effect.fn("readRelease")(function* (path: string) {
  const bytes = yield* readBytes(path);

  return yield* Schema.decodeEffect(Schema.fromJsonString(Release))(
    bytes.toString("utf8"),
  ).pipe(Effect.mapError(() => new InvalidRelease({ path })));
});

export const verifyFactory = Effect.fn("verifyFactory")(function* (
  release: Release,
) {
  const chain = yield* HouseChain;

  if ((yield* chain.directCode(release.factory)) !== release.factory_wasm) {
    return yield* new ReleaseDrift({ field: "factory code" });
  }

  const factory = yield* chain.factoryConfig(release.factory);

  if (
    !isDeepStrictEqual(factory, {
      provider: release.provider,
      resolver: release.resolver,
      resolver_hash: release.resolver_wasm,
      market_hash: release.market_wasm,
      fee_bps: release.fee_bps,
    })
  ) {
    return yield* new ReleaseDrift({ field: "factory config" });
  }
});

export const verifyRelease = Effect.fn("verifyRelease")(function* (
  release: Release,
) {
  const chain = yield* HouseChain;

  yield* verifyFactory(release);

  if ((yield* chain.directCode(release.resolver)) !== release.resolver_wasm) {
    return yield* new ReleaseDrift({ field: "Resolver code" });
  }

  const resolver = yield* chain.resolverConfig(release.resolver);

  if (
    !isDeepStrictEqual(resolver, {
      factory: release.factory,
      provider: release.provider,
      length: ROUND_LENGTH,
    })
  ) {
    return yield* new ReleaseDrift({ field: "Resolver config" });
  }
});

const reconcile = Effect.fn("reconcile")(function* (
  release: Release,
  round: Round,
  market: ContractId,
) {
  const chain = yield* HouseChain;
  const conflict = new ListingConflict({ start: round.start, market });

  if (market !== round.market) return yield* conflict;

  if (
    !isDeepStrictEqual(
      yield* chain.listing(release.factory, market),
      round.listing,
    )
  ) {
    return yield* conflict;
  }

  return market;
});

const awaitOpening = Effect.fn("awaitOpening")(function* (
  release: Release,
  start: number,
) {
  const chain = yield* HouseChain;
  let opening = yield* chain.fixing(release.resolver, start);

  while (
    opening === null &&
    (yield* chain.ledgerTime) < start + OPENING_WINDOW
  ) {
    yield* Effect.sleep(CAPTURE_POLL);
    opening = yield* chain.fixing(release.resolver, start);
  }

  return opening;
});

const confirm = Effect.fn("confirm")(function* (
  release: Release,
  round: Round,
  transaction: string,
  status: TransactionStatus,
) {
  const chain = yield* HouseChain;

  if (status === "failed") return ListingOutcome.Failed({ transaction });

  const market = yield* chain.marketAt(release.factory, round.start);

  if (status === "missing" || market === null) {
    return ListingOutcome.Pending({ transaction });
  }

  return ListingOutcome.Listed({
    market: yield* reconcile(release, round, market),
    transaction,
  });
});

const broadcast = Effect.fn("broadcast")(function* (
  release: Release,
  round: Round,
  listing: SignedTransaction,
) {
  const chain = yield* HouseChain;

  if (!(yield* listingAllowed)) return skipped("paused");

  const sent = yield* chain.submit(listing).pipe(
    Effect.as(true),
    Effect.catchTag("SubmissionUnknown", () => Effect.succeed(false)),
  );

  if (!sent) {
    return ListingOutcome.Pending({ transaction: listing.transaction });
  }

  return yield* confirm(
    release,
    round,
    listing.transaction,
    yield* chain.status(listing.transaction),
  );
});

const signListing = Effect.fn("signListing")(function* (
  release: Release,
  round: Round,
  signer: string,
) {
  const chain = yield* HouseChain;

  const envelope = yield* chain.prepare({
    contract: release.factory,
    signer,
    call: [
      "list_round",
      "--start",
      String(round.start),
      "--amount",
      String(round.listing.amount),
    ],
  });

  const approved = yield* approve(release, round, envelope);

  if (!(yield* listingAllowed)) return skipped("paused");

  const signed = yield* chain.sign(signer, approved);

  yield* (yield* Attempts).record({
    factory: release.factory,
    start: round.start,
    ...signed,
  });

  return yield* broadcast(release, round, signed);
});

const attempt = Effect.fn("attempt")(function* (
  release: Release,
  round: Round,
  signer: string,
) {
  const chain = yield* HouseChain;
  const listed = yield* chain.marketAt(release.factory, round.start);

  if (listed !== null) {
    return ListingOutcome.AlreadyListed({
      market: yield* reconcile(release, round, listed),
    });
  }

  if ((yield* chain.ledgerTime) >= round.start + OPENING_WINDOW)
    return skipped("window_closed");

  const opening = yield* awaitOpening(release, round.start);

  if (opening === null) return skipped("no_opening");

  if ([opening.redstone, opening.chainlink].includes("Divergent"))
    return skipped("divergent_opening");

  if (
    (yield* chain.balance(release.usdc, release.provider)) <
    round.listing.amount
  ) {
    return skipped("unfunded");
  }

  return yield* signListing(release, round, signer).pipe(inTurn(signer));
});

const resume = Effect.fn("resume")(function* (
  release: Release,
  round: Round,
  signer: string,
  previous: Attempt,
) {
  const chain = yield* HouseChain;
  const attempts = yield* Attempts;
  const status = yield* chain.status(previous.transaction);

  if (status === "success")
    return yield* confirm(release, round, previous.transaction, status);

  const listed = yield* chain.marketAt(release.factory, round.start);

  if (listed !== null) {
    return ListingOutcome.AlreadyListed({
      market: yield* reconcile(release, round, listed),
    });
  }

  const expired = (yield* chain.ledgerTime) >= round.start + OPENING_WINDOW;

  if (status === "missing" && !expired)
    return yield* broadcast(release, round, previous).pipe(inTurn(signer));

  yield* attempts.forget(round.start, release.factory);

  return yield* attempt(release, round, signer);
});

export const listBtcRound = Effect.fn("listBtcRound")(function* (
  release: Release,
  start: number,
  signer: string,
) {
  yield* verifyRelease(release);

  const round = roundOf(release, start);
  const previous = yield* (yield* Attempts).read(start, release.factory);

  return previous === null
    ? yield* attempt(release, round, signer)
    : yield* resume(release, round, signer, previous);
});

export const listRound = Effect.fn("listRound")(function* (
  request: ListingRequest,
) {
  if (request.market === "event") return yield* new EventMarketsUnsupported();

  const release = yield* readRelease(request.release);

  return yield* listBtcRound(release, request.start, request.signer).pipe(
    Effect.provideService(ListingAllowed, Effect.succeed(true)),
  );
});
