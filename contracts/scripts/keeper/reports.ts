import {
  Clock,
  Console,
  Context,
  Data,
  type Duration,
  Effect,
  Layer,
} from "effect";

import type { Charge, Check, Finality } from "../house/chain.ts";
import { ListingOutcome, type SkipReason } from "../house/listing.ts";
import { ROUND_LENGTH } from "../house/terms.ts";
import type { ContractId } from "../release-schema.ts";
import type { ReleaseHealth } from "./release-watch.ts";

export type Report = Data.TaggedEnum<{
  Captured: {
    readonly at: number;
    readonly redstone: Check;
    readonly chainlink: Check;
    readonly transaction: string | null;
  };
  CaptureMissed: { readonly at: number };
  Resolved: {
    readonly start: number;
    readonly market: ContractId;
    readonly result: Exclude<Finality, "Open">;
    readonly transaction: string | null;
  };
  PoolReturned: {
    readonly start: number;
    readonly market: ContractId;
    readonly transaction: string | null;
  };
  WinnerPaid: {
    readonly start: number;
    readonly market: ContractId;
    readonly owner: string;
    readonly transaction: string | null;
  };
  PayoutRefused: {
    readonly start: number;
    readonly market: ContractId;
    readonly owner: string;
    readonly problem: string;
  };
  Listing: { readonly start: number; readonly outcome: ListingOutcome };
  ListingPaused: { readonly start: number; readonly problem: string };
  Watched: ReleaseHealth;
  MatchListed: {
    readonly match: string;
    readonly market: ContractId;
    readonly kickoff: number;
    readonly transaction: string;
  };
  MatchNotListed: { readonly match: string; readonly reason: string };
  MatchWatched: {
    readonly match: string;
    readonly market: ContractId;
    readonly note: string;
  };
  Proposed: {
    readonly match: string;
    readonly market: ContractId;
    readonly result: "Yes" | "No";
    readonly seen: string;
    readonly transaction: string;
  };
  Finalized: {
    readonly match: string;
    readonly market: ContractId;
    readonly result: Finality;
    readonly transaction: string;
  };
  BondReturned: {
    readonly market: ContractId;
    readonly transaction: string;
  };
  Signed: {
    readonly signer: string;
    readonly contract: ContractId;
    readonly name: string;
    readonly usdc: bigint;
    readonly fee_limit: number;
    readonly transaction: string;
  };
  Charged: Charge & {
    readonly transaction: string;
    readonly fees_since_start: number;
  };
  Unconfirmed: { readonly transaction: string };
  Retrying: { readonly task: string; readonly problem: string };
}>;

export const Report = Data.taggedEnum<Report>();

const short = (address: string) =>
  `${address.slice(0, 4)}…${address.slice(-4)}`;

const link = (transaction: string) =>
  `https://stellar.expert/explorer/testnet/tx/${transaction}`;

export const timeOfDay = (seconds: number, withSeconds = false) =>
  new Date(seconds * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : undefined),
  });

export const dayAndTime = (seconds: number) =>
  `${new Date(seconds * 1000).toLocaleDateString("en-GB", { weekday: "short" })} ${timeOfDay(seconds)}`;

export const dollars = (stroops: bigint) =>
  `$${(Number(stroops) / 1e7).toFixed(2)}`;

export const lumens = (stroops: number | bigint) =>
  `${(Number(stroops) / 1e7).toFixed(4)} XLM`;

export const roundAt = (start: number) =>
  `the BTC round ${dayAndTime(start)}-${timeOfDay(start + ROUND_LENGTH)}`;

const SKIPS: Record<SkipReason, string> = {
  paused: "listing is paused",
  window_closed: "it was too late to open it",
  no_opening: "no opening price was recorded in time",
  divergent_opening: "the opening prices disagree",
  unfunded:
    "the house does not hold the $250 it needs, and `bun run restock:house` buys more",
};

const describeListing = ListingOutcome.$match({
  Listed: ({ market }) => `is open for trading at ${short(market)}`,
  AlreadyListed: ({ market }) => `was already open at ${short(market)}`,
  Pending: ({ transaction }) =>
    `is waiting for confirmation: ${link(transaction)}`,
  Failed: ({ transaction }) => `failed to open: ${link(transaction)}`,
  Skipped: ({ reason }) => `was not opened: ${SKIPS[reason]}`,
});

const describe = Report.$match({
  Captured: ({ at, redstone, chainlink }) =>
    `PRICE     BTC price recorded for ${timeOfDay(at)} (RedStone: ${redstone}, Chainlink: ${chainlink})`,
  CaptureMissed: ({ at }) =>
    `PRICE     no BTC price could be recorded for ${timeOfDay(at)}; that round voids`,
  Resolved: ({ start, result }) => `RESULT    ${roundAt(start)}: ${result}`,
  PoolReturned: ({ market, transaction }) =>
    transaction === null
      ? `POOL      ${short(market)} had already returned its pool`
      : `POOL      ${short(market)} returned its pool to the house`,
  WinnerPaid: ({ market, owner }) =>
    `PAID      ${short(owner)} has their winnings from ${short(market)}`,
  PayoutRefused: ({ market, owner, problem }) =>
    `PROBLEM   ${short(owner)} was not paid from ${short(market)}: ${problem}`,
  Listing: ({ start, outcome }) =>
    `ROUND     ${roundAt(start)} ${describeListing(outcome)}`,
  ListingPaused: ({ start, problem }) =>
    `ROUND     ${roundAt(start)} was not opened: ${problem}`,
  Watched: ({ feed_problem, changed_feeds, renew }) =>
    [
      `FEEDS     ${feed_problem ?? "the BTC price feeds match the release"}`,
      ...changed_feeds.map((feed) => `upgraded: ${short(feed)}`),
      ...renew.map(
        ({ name, remaining }) =>
          `renew the ${name} storage, ${remaining} ledgers left`,
      ),
    ].join("; "),
  Retrying: ({ task, problem }) => `RETRYING  to ${task}: ${problem}`,
  MatchListed: ({ match, market, kickoff }) =>
    `MATCH     ${match} is open for trading at ${short(market)} until ${dayAndTime(kickoff)}`,
  MatchNotListed: ({ match, reason }) =>
    `MATCH     ${match} was not listed: ${reason}`,
  MatchWatched: ({ match, note }) => `MATCH     ${match}: ${note}`,
  Proposed: ({ match, result, seen }) =>
    `RESULT    ${match}: ${result} was reported (${seen})`,
  Finalized: ({ match, result }) => `RESULT    ${match}: ${result} is final`,
  BondReturned: ({ market }) =>
    `DEPOSIT   ${short(market)} returned the house's deposit`,
  Signed: ({ signer, contract, name, usdc, fee_limit }) =>
    `SIGNED    ${signer} signed ${name} on ${short(contract)}: ${usdc === 0n ? "moves no dollars" : `moves ${dollars(usdc)} of its test USDC`}, fee up to ${lumens(fee_limit)}`,
  Charged: ({ transaction, succeeded, fee, fees_since_start }) =>
    `${succeeded ? "SENT  " : "FAILED"}    ${lumens(fee)} fee, ${lumens(fees_since_start)} since start  ${link(transaction)}`,
  Unconfirmed: ({ transaction }) =>
    `UNKNOWN   sent but not confirmed yet  ${link(transaction)}`,
});

export class Reports extends Context.Service<
  Reports,
  { publish(report: Report): Effect.Effect<void> }
>()("@delfos/contracts/Reports") {
  static readonly console = Layer.succeed(
    Reports,
    Reports.of({
      publish: Effect.fn("publish")(function* (report) {
        const time = timeOfDay((yield* Clock.currentTimeMillis) / 1000, true);

        yield* Console.log(`${time}  ${describe(report)}`);
      }),
    }),
  );
}

const TASK_LIMIT = "45 seconds";

export const retryable = () => {
  const problems = new Map<string, string>();

  return <A, E extends { readonly message: string }, R>(
    task: string,
    work: Effect.Effect<A, E, R>,
    limit: Duration.Input = TASK_LIMIT,
  ) =>
    work.pipe(
      Effect.timeout(limit),
      Effect.tap(() => Effect.sync(() => problems.delete(task))),
      Effect.catch(({ message: problem }) =>
        Effect.gen(function* () {
          if (problems.get(task) === problem) return null;

          problems.set(task, problem);

          yield* (yield* Reports).publish(Report.Retrying({ task, problem }));

          return null;
        }),
      ),
    );
};
