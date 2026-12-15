import { Effect, Schema } from "effect";

import { TESTNET_FLAGS, TESTNET_USDC_ISSUER } from "../release-schema.ts";
import { StellarCli } from "../stellar-cli.ts";

export const READER = TESTNET_USDC_ISSUER;

export const run = Effect.fn("run")(function* (
  args: ReadonlyArray<string>,
  input?: string,
) {
  const stellar = yield* StellarCli;

  return yield* stellar.run(args, input);
});

export const decodeOutput = <S extends Schema.Top>(
  schema: S,
  args: ReadonlyArray<string>,
  input?: string,
) =>
  run(args, input).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))),
  );

export const encodeXdr = (type: string, value: Schema.Json) =>
  run(["xdr", "encode", "--type", type], JSON.stringify(value));

export const decodeXdr = <S extends Schema.Top>(
  type: string,
  schema: S,
  xdr: string,
) =>
  decodeOutput(
    schema,
    ["xdr", "decode", "--type", type, "--output", "json"],
    xdr,
  );

export const invocation = (contract: string, call: ReadonlyArray<string>) => [
  "contract",
  "invoke",
  "--id",
  contract,
  "--source-account",
  READER,
  "--send=no",
  ...TESTNET_FLAGS,
  "--",
  ...call,
];

export const read = <S extends Schema.Top>(
  contract: string,
  schema: S,
  call: ReadonlyArray<string>,
) => decodeOutput(schema, invocation(contract, call));

const Footprint = Schema.Struct({
  read_only: Schema.Array(Schema.Json),
  read_write: Schema.Array(Schema.Json),
});

const Simulated = Schema.Struct({
  tx: Schema.Struct({
    tx: Schema.Struct({
      ext: Schema.Struct({
        v1: Schema.Struct({
          resources: Schema.Struct({
            footprint: Footprint,
            instructions: Schema.Int,
            disk_read_bytes: Schema.Int,
            write_bytes: Schema.Int,
          }),
          resource_fee: Schema.FiniteFromString,
        }),
      }),
    }),
  }),
});

export const simulate = Effect.fn("simulate")(function* (
  contract: string,
  call: ReadonlyArray<string>,
) {
  const built = yield* run([
    "contract",
    "invoke",
    "--id",
    contract,
    "--source-account",
    READER,
    "--build-only",
    ...TESTNET_FLAGS,
    "--",
    ...call,
  ]);

  const simulated = yield* run(
    ["tx", "simulate", "--source-account", READER, ...TESTNET_FLAGS],
    built,
  );

  const envelope = yield* decodeXdr(
    "TransactionEnvelope",
    Simulated,
    simulated,
  );

  const { resources, resource_fee } = envelope.tx.tx.ext.v1;

  return { ...resources, resource_fee };
});
