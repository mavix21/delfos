import { Effect, Schema } from "effect";

import { ContractId, TESTNET_USDC } from "../release-schema.ts";
import { ChainUnavailable } from "./chain.ts";

interface AuthorizedCall {
  readonly function: {
    readonly contract_fn: {
      readonly contract_address: string;
      readonly function_name: string;
      readonly args: ReadonlyArray<Schema.Json>;
    };
  };
  readonly sub_invocations: ReadonlyArray<AuthorizedCall>;
}

const AuthorizedCall: Schema.Codec<AuthorizedCall> = Schema.Struct({
  function: Schema.Struct({
    contract_fn: Schema.Struct({
      contract_address: Schema.String,
      function_name: Schema.String,
      args: Schema.Array(Schema.Json),
    }),
  }),
  sub_invocations: Schema.Array(Schema.suspend(() => AuthorizedCall)),
});

const TransferArguments = Schema.Tuple([
  Schema.Struct({ address: Schema.String }),
  Schema.Struct({ address: Schema.String }),
  Schema.Struct({ i128: Schema.BigIntFromString }),
]);

const Invocation = Schema.Struct({
  body: Schema.Struct({
    invoke_host_function: Schema.Struct({
      host_function: Schema.Struct({
        invoke_contract: Schema.Struct({
          contract_address: ContractId,
          function_name: Schema.String,
        }),
      }),
      auth: Schema.Array(Schema.Struct({ root_invocation: AuthorizedCall })),
    }),
  }),
});

const Signable = Schema.Struct({
  tx: Schema.Struct({
    tx: Schema.Struct({
      fee: Schema.Int,
      operations: Schema.Tuple([Invocation]),
    }),
  }),
});

const dollarsMoved = (
  call: AuthorizedCall,
): Effect.Effect<bigint, Schema.SchemaError> =>
  Effect.gen(function* () {
    const { contract_address, function_name, args } = call.function.contract_fn;
    let moved = 0n;

    if (contract_address === TESTNET_USDC && function_name === "transfer") {
      const [, , { i128 }] =
        yield* Schema.decodeUnknownEffect(TransferArguments)(args);

      moved += i128;
    }

    for (const child of call.sub_invocations)
      moved += yield* dollarsMoved(child);

    return moved;
  });

export const spendingOf = Effect.fn("spendingOf")(
  function* (envelope: Schema.Json) {
    const { fee, operations } = (yield* Schema.decodeUnknownEffect(Signable)(
      envelope,
    )).tx.tx;

    const [
      {
        body: {
          invoke_host_function: { host_function, auth },
        },
      },
    ] = operations;

    let usdc = 0n;

    for (const { root_invocation } of auth)
      usdc += yield* dollarsMoved(root_invocation);

    return {
      contract: host_function.invoke_contract.contract_address,
      name: host_function.invoke_contract.function_name,
      usdc,
      fee_limit: fee,
    };
  },
  Effect.mapError(
    () =>
      new ChainUnavailable({
        operation: "tell what this transaction spends, so it was not signed",
      }),
  ),
);
