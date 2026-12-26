import { isDeepStrictEqual } from "node:util";

import { Effect, Schema } from "effect";

import {
  FEE_CAP_STROOPS,
  OPENING_WINDOW,
  type Release,
  type Round,
} from "./terms.ts";

export class EnvelopeRejected extends Schema.TaggedError<EnvelopeRejected>()(
  "EnvelopeRejected",
  { problem: Schema.String },
) {
  override get message() {
    return `Refused to sign this transaction: ${this.problem}`;
  }
}

const Invocation = Schema.Struct({
  source_account: Schema.Null,
  body: Schema.Struct({
    invoke_host_function: Schema.Struct({
      host_function: Schema.Json,
      auth: Schema.Array(Schema.Json),
    }),
  }),
});

export const Envelope = Schema.Struct({
  tx: Schema.Struct({
    tx: Schema.Struct({
      source_account: Schema.String,
      fee: Schema.Int,
      seq_num: Schema.String,
      cond: Schema.Json,
      memo: Schema.Literal("none"),
      operations: Schema.Tuple([Invocation]),
      ext: Schema.Json,
    }),
    signatures: Schema.Tuple([]),
  }),
});

export type Envelope = typeof Envelope.Type;

export const decodeEnvelope = (json: string) =>
  Schema.decodeEffect(Schema.fromJsonString(Envelope), {
    onExcessProperty: "error",
  })(json).pipe(
    Effect.mapError(
      () =>
        new EnvelopeRejected({
          problem: "it is not a single contract call without signatures",
        }),
    ),
  );

export const call = (
  contract: string,
  name: string,
  args: ReadonlyArray<Schema.Json>,
  calls: ReadonlyArray<Schema.Json>,
) => ({
  function: {
    contract_fn: { contract_address: contract, function_name: name, args },
  },
  sub_invocations: calls,
});

const listingArgs = (round: Round) => [
  { u64: String(round.start) },
  { i128: String(round.listing.amount) },
];

export const listingAuthorization = (release: Release, round: Round) => {
  const amount = { i128: String(round.listing.amount) };

  const transfer = call(
    release.usdc,
    "transfer",
    [{ address: release.provider }, { address: round.market }, amount],
    [],
  );

  const seed = call(round.market, "seed", [amount], [transfer]);

  return {
    credentials: "source_account",
    root_invocation: call(release.factory, "list_round", listingArgs(round), [
      seed,
    ]),
  };
};

export interface ExpectedCall {
  readonly contract: string;
  readonly name: string;
  readonly args: ReadonlyArray<Schema.Json>;
  readonly auth: ReadonlyArray<Schema.Json>;
}

export const approveCall = Effect.fn("approveCall")(function* (
  expected: ExpectedCall,
  envelope: Envelope,
) {
  const transaction = envelope.tx.tx;
  const [operation] = transaction.operations;
  const { host_function, auth } = operation.body.invoke_host_function;

  const invocation = {
    invoke_contract: {
      contract_address: expected.contract,
      function_name: expected.name,
      args: expected.args,
    },
  };

  if (!isDeepStrictEqual(host_function, invocation)) {
    return yield* new EnvelopeRejected({
      problem: `it is not the expected ${expected.name} call`,
    });
  }

  if (!isDeepStrictEqual(auth, expected.auth)) {
    return yield* new EnvelopeRejected({
      problem: `it authorizes something other than ${expected.name}`,
    });
  }

  if (transaction.fee > FEE_CAP_STROOPS) {
    return yield* new EnvelopeRejected({ problem: "its fee is above the cap" });
  }
});

export const approve = Effect.fn("approve")(function* (
  release: Release,
  round: Round,
  envelope: Envelope,
) {
  const transaction = envelope.tx.tx;

  if (transaction.source_account !== release.provider) {
    return yield* new EnvelopeRejected({
      problem: "the house does not pay for it",
    });
  }

  yield* approveCall(
    {
      contract: release.factory,
      name: "list_round",
      args: listingArgs(round),
      auth: [listingAuthorization(release, round)],
    },
    envelope,
  );

  return {
    tx: {
      ...envelope.tx,
      tx: {
        ...transaction,
        cond: {
          time: {
            min_time: String(round.start),
            max_time: String(round.start + OPENING_WINDOW - 1),
          },
        },
      },
    },
  };
});
