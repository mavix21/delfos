import { ContractId } from "@delfos/account/release";
import { Schema } from "effect";
import {
  EventId,
  EventReason,
  Fixture,
  Owner,
  Rules,
  Reason,
  Result,
} from "./events.ts";

export const Coverage = Schema.Struct({
  firstLedger: Schema.Int,
  throughLedger: Schema.Int,
});

const Finalization = Schema.Struct({
  result: Result,
  reason: Schema.Union([Reason, EventReason]),
  transaction: Schema.String,
  ledger: Schema.Int,
});

export const roundFields = {
  market: ContractId,
  fixture: Schema.optionalKey(Schema.NullOr(Fixture)),
  start: Schema.BigInt,
  cutoff: Schema.BigInt,
  final: Schema.NullOr(Finalization),
};

export const stamp = {
  id: EventId,
  ledger: Schema.Int,
  closedAt: Schema.String,
  transaction: Schema.String,
};

export const ProbabilityBps = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 10000 }),
);

export const Point = Schema.Struct({
  ...stamp,
  probabilityBps: ProbabilityBps,
});

const Verdict = Schema.Tuple([
  Schema.Literals([
    "Agreeing",
    "Divergent",
    "Invalid",
    "Future",
    "Stale",
    "Late",
  ]),
]);

const check = <S extends Schema.Top>(record: S) =>
  Schema.Union([
    Schema.Tuple([Schema.Literal("Unavailable"), Schema.Int]),
    Schema.Tuple([Schema.Literal("Read"), Verdict, record]),
  ]);

export const Fixing = Schema.Struct({
  t: Schema.BigInt,
  ledger: Schema.Int,
  captured_at: Schema.BigInt,
  primary: Schema.Struct({ price: Schema.BigInt, timestamp: Schema.BigInt }),
  redstone: check(
    Schema.Struct({
      price: Schema.BigInt,
      package_timestamp: Schema.BigInt,
      write_timestamp: Schema.BigInt,
      decimals: Schema.BigInt,
    }),
  ),
  chainlink: check(
    Schema.Struct({
      answer: Schema.BigInt,
      round_id: Schema.BigInt,
      timestamp: Schema.BigInt,
    }),
  ),
});

const covered = Coverage.fields;

export const Rounds = Schema.Struct({
  ...covered,
  rounds: Schema.Array(Schema.Struct(roundFields)),
});

export const Chart = Schema.Struct({
  ...covered,
  ...roundFields,
  points: Schema.NonEmptyArray(Point),
});

export const Receipt = Schema.Struct({
  ...covered,
  ...roundFields,
  listedBy: Schema.String,
  opening: Fixing,
  closing: Schema.NullOr(Fixing),
});

const amount = Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n));

const quote = Schema.NullOr(
  Schema.Struct({
    amount,
    usdcOut: amount,
    expiresAt: Schema.BigInt,
  }),
);

export const Portfolio = Schema.Struct({
  ...covered,
  positions: Schema.Array(
    Schema.Struct({
      ...roundFields,
      yes: amount,
      no: amount,
      cashOut: Schema.NullOr(Schema.Struct({ Yes: quote, No: quote })),
      payout: Schema.NullOr(amount),
    }),
  ),
});

const outcome = Schema.Literals(["Yes", "No"]);
const entry = { ...stamp, ...roundFields };

export const History = Schema.Struct({
  ...covered,
  entries: Schema.Array(
    Schema.Union([
      Schema.Struct({
        ...entry,
        kind: Schema.Literal("bought"),
        details: Schema.Struct({ outcome, usdc_in: amount }),
      }),
      Schema.Struct({
        ...entry,
        kind: Schema.Literal("sold"),
        details: Schema.Struct({ outcome, usdc_out: amount }),
      }),
      Schema.Struct({
        ...entry,
        kind: Schema.Literal("redeemed"),
        details: Schema.Struct({ paid: amount }),
      }),
      Schema.Struct({
        ...entry,
        kind: Schema.Literals(["split", "merge"]),
        details: Schema.Struct({ amount }),
      }),
    ]),
  ),
  before: Schema.NullOr(EventId),
});

export const Football = Schema.Struct({
  ...covered,
  matches: Schema.Array(
    Schema.Struct({
      ...roundFields,
      fixture: Fixture,
      probabilityBps: Schema.NullOr(ProbabilityBps),
    }),
  ),
});

const proposal = Schema.Struct({
  proposer: Owner,
  at: Schema.BigInt,
  until: Schema.BigInt,
  result: Schema.Tuple([Result]),
});

export const Evidence = Schema.Struct({
  rules: Rules,
  finished: Schema.NullOr(Schema.BigInt),
  claim: Schema.Union([
    Schema.Tuple([Schema.Literal("Awaiting")]),
    Schema.Tuple([Schema.Literal("Proposed"), proposal]),
    Schema.Tuple([
      Schema.Literal("Disputed"),
      proposal,
      Schema.Struct({ challenger: Owner, at: Schema.BigInt }),
    ]),
  ]),
});

export const MatchReceipt = Schema.Struct({
  ...covered,
  ...roundFields,
  listedBy: Schema.String,
  ...Evidence.fields,
});
