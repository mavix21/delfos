import { Effect, Schema } from "effect";
import plan from "../../event-plan.json" with { type: "json" };
import btc from "../../deployments/testnet-btc.json" with { type: "json" };
import {
  HouseChain,
  type Invocation,
  SubmissionUnknown,
} from "../house/chain.ts";
import { approveCall, call, EnvelopeRejected } from "../house/envelope.ts";
import { fixtureMarket } from "../house/identity.ts";
import { HouseAccount } from "../house/terms.ts";
import { ReleaseDrift } from "../house/listing.ts";
import { ContractId, TESTNET_FLAGS, TESTNET_USDC } from "../release-schema.ts";
import { inTurn } from "../house/turns.ts";
import { StellarCli } from "../stellar-cli.ts";
import { Fixture } from "./feed.ts";

export const factory = ContractId.make(plan.factory);
export const resolver = ContractId.make(plan.resolver);
const provider = btc.provider;
export const MATCH_BOND = 100_000_000n;
export const MATCH_SEED = 2_500_000_000n;
const seed = String(MATCH_SEED);

const Terms = Schema.Struct({
  arbiter: HouseAccount,
  contracts: Schema.Struct({
    provider: Schema.Literal(provider),
    resolver: Schema.Literal(resolver),
    market_hash: Schema.Literal(btc.market_wasm),
    resolver_hash: Schema.Literal(plan.resolverHash),
    fee_bps: Schema.Literal(100),
  }),
});

const proposal = Schema.Struct({ until: Schema.Int });

const Receipt = Schema.Struct({
  rules: Schema.Struct({
    fixture: Fixture,
    deadline: Schema.Int,
    window: Schema.Int,
  }),
  finished: Schema.NullOr(Schema.Int),
  claim: Schema.Union([
    Schema.Literal("Awaiting"),
    Schema.Struct({ Proposed: proposal }),
    Schema.Struct({ Disputed: Schema.Tuple([proposal, Schema.Json]) }),
  ]),
});

const read = Effect.fn("footballRead")(function* <S extends Schema.Top>(
  contract: ContractId,
  schema: S,
  args: ReadonlyArray<string>,
) {
  const cli = yield* StellarCli;

  const raw = yield* cli.run([
    "contract",
    "invoke",
    "--id",
    contract,
    "--source-account",
    provider,
    "--send=no",
    ...TESTNET_FLAGS,
    "--",
    ...args,
  ]);

  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(raw);
});

export const verifyEventCode = Effect.gen(function* () {
  const chain = yield* HouseChain;

  if (
    (yield* chain.directCode(factory)) !== plan.factoryHash ||
    (yield* chain.directCode(resolver)) !== plan.resolverHash
  )
    return yield* new ReleaseDrift({ field: "event code" });
});

export const checkedMarket = Effect.fn("checkedMarket")(function* (id: number) {
  yield* verifyEventCode;
  const { arbiter } = yield* read(factory, Terms, ["terms"]);

  return { market: ContractId.make(fixtureMarket(factory, id)), arbiter };
});

export const receipt = (market: ContractId) =>
  read(resolver, Receipt, ["receipt", "--market", market]);

export const listed = (market: ContractId) =>
  read(factory, Schema.Boolean, ["is_market", "--market", market]);

export const listing = (market: ContractId) =>
  read(factory, Schema.Struct({ start: Schema.Int }), [
    "listing",
    "--market",
    market,
  ]);

const signAndSubmit = Effect.fn("signAndSubmit")(function* (
  invocation: Invocation,
  args: ReadonlyArray<Schema.Json>,
  children: ReadonlyArray<Schema.Json>,
) {
  const chain = yield* HouseChain;
  const envelope = yield* chain.prepare(invocation);

  const {
    contract,
    signer,
    call: [name],
  } = invocation;

  if (envelope.tx.tx.source_account !== provider)
    return yield* new EnvelopeRejected({ problem: "wrong football provider" });

  const auth = [
    {
      credentials: "source_account",
      root_invocation: call(contract, name, args, children),
    },
  ];

  yield* approveCall({ contract, name, args, auth }, envelope);
  const transaction = yield* chain.sign(signer, envelope);
  yield* chain.submit(transaction);

  return transaction.transaction;
});

const signed = (
  invocation: Invocation,
  args: ReadonlyArray<Schema.Json>,
  children: ReadonlyArray<Schema.Json>,
) => signAndSubmit(invocation, args, children).pipe(inTurn(invocation.signer));

const transfer = (to: ContractId, amount: string) =>
  call(
    TESTNET_USDC,
    "transfer",
    [{ address: provider }, { address: to }, { i128: amount }],
    [],
  );

export const list = Effect.fn("listMatch")(function* (
  signer: string,
  market: ContractId,
  fixture: Fixture,
) {
  const amount = { i128: seed };

  const args = [
    {
      map: [
        { key: { symbol: "away" }, val: { string: fixture.away } },
        { key: { symbol: "home" }, val: { string: fixture.home } },
        { key: { symbol: "id" }, val: { u32: fixture.id } },
        { key: { symbol: "kickoff" }, val: { u64: String(fixture.kickoff) } },
      ],
    },
    amount,
  ];

  const transaction = yield* signed(
    {
      signer,
      contract: factory,
      call: [
        "list_match",
        "--fixture",
        JSON.stringify(fixture),
        "--amount",
        seed,
      ],
    },
    args,
    [call(market, "seed", [amount], [transfer(market, seed)])],
  );

  if (!(yield* listed(market)))
    return yield* new SubmissionUnknown({ transaction });

  return transaction;
});

export const finish = (signer: string, market: ContractId) =>
  signed(
    { signer, contract: resolver, call: ["finish", "--market", market] },
    [{ address: market }],
    [],
  );

export const propose = (
  signer: string,
  market: ContractId,
  result: "Yes" | "No",
) =>
  signed(
    {
      signer,
      contract: resolver,
      call: [
        "propose",
        "--market",
        market,
        "--proposer",
        provider,
        "--result",
        result,
      ],
    },
    [{ address: market }, { address: provider }, { vec: [{ symbol: result }] }],
    [transfer(resolver, String(MATCH_BOND))],
  );
