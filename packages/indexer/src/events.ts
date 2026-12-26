import { ContractId } from "@delfos/account/release";
import { RESOLVER } from "@delfos/account/round";
import { eventPlan, TradeOrder } from "@delfos/account/trade";
import { StrKey } from "@stellar/stellar-sdk";
import { Predicate, Schema } from "effect";

export const EventId = Schema.String.check(
  Schema.isPattern(/^\d{19}-\d{10}$/),
).pipe(Schema.brand("EventId"));

export const Owner = Schema.String.check(
  Schema.makeFilter(
    (address: string) =>
      StrKey.isValidEd25519PublicKey(address) ||
      StrKey.isValidContract(address),
  ),
).pipe(Schema.brand("Owner"));

const amount = Schema.BigInt.check(Schema.isGreaterThanBigInt(0n));
const units = Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n));

const hash = Schema.Uint8Array.check(
  Schema.isMinLength(32),
  Schema.isMaxLength(32),
);

export const Fixture = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThan(0)),
  home: Schema.NonEmptyString,
  away: Schema.NonEmptyString,
  kickoff: amount,
});

export const Rules = Schema.Struct({
  question: Schema.Literal("pl_home_win_v1"),
  fixture: Fixture,
  provider: Owner,
  arbiter: Owner,
  resolver: Schema.Literal(eventPlan.resolver),
  fee_bps: Schema.Int,
  bond: amount,
  window: amount,
  deadline: amount,
});

export const Listed = Schema.Struct({
  kind: Schema.Literal("listed"),
  market: ContractId,
  start: amount,
  data: Schema.Struct({
    listing: Schema.Union([
      Schema.Struct({ rules: Rules, start: amount, rules_hash: hash, amount }),
      Schema.Struct({
        question: Schema.Literal("btc_higher_v1"),
        resolver: Schema.Literal(RESOLVER),
        provider: Owner,
        start: amount,
        cutoff: amount,
        fee_bps: Schema.Int,
        rules_hash: hash,
        amount,
      }),
    ]),
  }),
});

export const Result = Schema.Literals(["Yes", "No", "Void"]);

export const EventReason = Schema.Literals([
  "Arbitrated",
  "Unchallenged",
  "Deadline",
]);

export const EventFinalized = Schema.Struct({
  result: Schema.Tuple([Result]),
  reason: Schema.Tuple([EventReason]),
});

export const Reason = Schema.Literals([
  "Higher",
  "NotHigher",
  "MissingClose",
  "Divergence",
]);

export const Finalized = Schema.Struct({
  start: amount,
  end: amount,
  result: Schema.Tuple([Result]),
  reason: Schema.Tuple([Reason]),
});

const trade = {
  yes: amount,
  no: amount,
  fee: units,
  outcome: Schema.Tuple([TradeOrder.fields.outcome]),
};

const burned = {
  yes: units,
  no: units,
  result: Schema.Tuple([Result]),
  paid: units,
};

const completeSets = Schema.Struct({ amount });

export const MarketEvent = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("seeded"),
    account: Owner,
    data: completeSets,
  }),
  Schema.Struct({
    kind: Schema.Literal("bought"),
    account: Owner,
    data: Schema.Struct({
      ...trade,
      usdc_in: amount,
      net: amount,
      shares_out: amount,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("sold"),
    account: Owner,
    data: Schema.Struct({
      ...trade,
      shares_in: amount,
      gross: amount,
      usdc_out: amount,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("split"),
    account: Owner,
    data: completeSets,
  }),
  Schema.Struct({
    kind: Schema.Literal("merge"),
    account: Owner,
    data: completeSets,
  }),
  Schema.Struct({
    kind: Schema.Literal("redeemed"),
    account: Owner,
    data: Schema.Struct(burned),
  }),
  Schema.Struct({
    kind: Schema.Literal("pool_redeemed"),
    account: Owner,
    data: Schema.Struct({ ...burned, payout: units, fees: units }),
  }),
  Schema.Struct({
    kind: Schema.Literal("resolved"),
    data: Schema.Struct({ result: Schema.Tuple([Result]) }),
  }),
]).pipe(Schema.toTaggedUnion("kind"));

const probability = (yes: bigint, no: bigint) =>
  Number((10_000n * no) / (yes + no));

function traded(
  owner: typeof Owner.Type,
  data:
    | (typeof MarketEvent.cases.bought.Type)["data"]
    | (typeof MarketEvent.cases.sold.Type)["data"],
  shares: bigint,
) {
  const {
    yes,
    no,
    outcome: [outcome],
  } = data;

  return {
    owner,
    yes_delta: outcome === "Yes" ? shares : 0n,
    no_delta: outcome === "No" ? shares : 0n,
    probability_bps: probability(yes, no),
    details: { ...data, outcome },
  };
}

export const observation = {
  owner: null,
  yes_delta: 0n,
  no_delta: 0n,
  probability_bps: null,
};

export const project = MarketEvent.match({
  seeded: ({ account, data }) => ({
    ...observation,
    probability_bps: probability(data.amount, data.amount),
    details: { provider: account, ...data },
  }),
  bought: ({ account, data }) => traded(account, data, data.shares_out),
  sold: ({ account, data }) => traded(account, data, -data.shares_in),
  split: ({ account, data }) => ({
    ...observation,
    owner: account,
    yes_delta: data.amount,
    no_delta: data.amount,
    details: data,
  }),
  merge: ({ account, data }) => ({
    ...observation,
    owner: account,
    yes_delta: -data.amount,
    no_delta: -data.amount,
    details: data,
  }),
  redeemed: ({ account, data }) => ({
    ...observation,
    owner: account,
    yes_delta: -data.yes,
    no_delta: -data.no,
    details: { ...data, result: data.result[0] },
  }),
  pool_redeemed: ({ account, data }) => ({
    ...observation,
    details: { provider: account, ...data, result: data.result[0] },
  }),
  resolved: ({ data }) => ({
    ...observation,
    details: { result: data.result[0] },
  }),
});

export const json = <A>(value: A) =>
  JSON.stringify(value, (_, field) =>
    Predicate.isBigInt(field) ? String(field) : field,
  );
