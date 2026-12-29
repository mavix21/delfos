import {
  type AnchorSignedOut,
  type AnchorTransfer,
  type Direction,
  openSession,
  readLimits,
  readTransfer,
  requestChallenge,
  startTransfer,
} from "@delfos/account/anchor";
import { Ledger } from "@delfos/account/ledger";
import {
  landedDeposit,
  landedWithdrawal,
  type Withdrawal,
} from "@delfos/account/withdrawal";
import { WithdrawalBody } from "@delfos/relayer/answer";
import { Data, Effect, Option, Schema } from "effect";

import { getLocale } from "../paraglide/runtime.js";
import { connectAhead } from "../trading/offer";
import { followSubmission } from "../trading/settlement";
import {
  type Account,
  clearSession,
  dropSigned,
  keepHash,
  keepSigned,
  storedSession,
  storeSession,
  storeTransfer,
  storedTransfer,
  type TransferRecord,
  whileSending,
} from "./record";

export type TransferFailure =
  | "cancelled"
  | "signing"
  | "unsent"
  | "unreachable"
  | "signed-out";

export type TransferProblem = { problem: TransferFailure };

export type Sighting = AnchorTransfer & { arrived: bigint | null };

const WithdrawalText = Schema.fromJsonString(WithdrawalBody);

const encodeWithdrawal = Schema.encodeEffect(WithdrawalText);

const decodeWithdrawal = Schema.decodeEffect(WithdrawalText);

const sending = new Map<string, ReturnType<typeof deliverStored>>();

const reasons = new Map<string | undefined, TransferFailure>([
  ["cancelled", "cancelled"],
  ["signing", "signing"],
  ["refused", "unsent"],
]);

type Fault = { readonly _tag: string; readonly reason?: string };

const failureOf = ({ _tag, reason }: Fault): TransferFailure =>
  _tag === "SessionEnded"
    ? "signed-out"
    : (reasons.get(reason) ?? "unreachable");

const run = <A, E extends Fault>(
  work: Effect.Effect<A, E, Ledger>,
): Promise<A | TransferProblem> =>
  work.pipe(
    Effect.catch((error) =>
      Effect.succeed<TransferProblem>({ problem: failureOf(error) }),
    ),
    Effect.provide(Ledger.testnet),
    Effect.runPromise,
  );

const session = (account: Account) =>
  Effect.promise(() => storedSession(account));

const traderOf = (account: Account) =>
  Effect.flatten(Effect.promise(() => connectAhead(account)));

const openAnchorSession = Effect.fn("openAnchorSession")(function* (
  account: Account,
) {
  const { trader, challenge } = yield* Effect.all(
    { trader: traderOf(account), challenge: requestChallenge(account) },
    { concurrency: "unbounded" },
  );

  const token = yield* openSession(yield* trader.answerChallenge(challenge));

  yield* Effect.promise(() => storeSession(account, token));

  return token;
});

class SessionEnded extends Data.TaggedError("SessionEnded")<{}> {}

const withSession = <A, E, R>(
  account: Account,
  use: (token: string) => Effect.Effect<A, E | AnchorSignedOut, R>,
) =>
  Effect.gen(function* () {
    const token = yield* session(account);

    return token ? yield* use(token) : yield* new SessionEnded();
  }).pipe(
    Effect.catchTag("AnchorSignedOut", () =>
      Effect.andThen(
        Effect.promise(() => clearSession(account)),
        Effect.fail(new SessionEnded()),
      ),
    ),
  );

export const signInAgain = (account: Account) =>
  run(Effect.as(openAnchorSession(account), null));

export const limitsOf = (direction: Direction) => run(readLimits(direction));

const start = Effect.fn("start")(function* (
  account: Account,
  direction: Direction,
  token: string,
) {
  const { id, url } = yield* startTransfer(
    token,
    account,
    direction,
    getLocale(),
  );

  const record: TransferRecord = {
    direction,
    id,
    page: url,
    startedAt: Date.now(),
  };

  yield* Effect.promise(() => storeTransfer(account, record));

  return record;
});

export const beginTransfer = (account: Account, direction: Direction) =>
  run(
    Effect.flatMap(openAnchorSession(account), (token) =>
      start(account, direction, token),
    ),
  );

export const renewTransfer = (account: Account, direction: Direction) =>
  run(withSession(account, (token) => start(account, direction, token)));

const arrival = (account: Account, hash: string) =>
  landedDeposit(hash, account).pipe(
    Effect.orElseSucceed(() => Option.none<bigint>()),
    Effect.map(Option.getOrNull),
  );

export const lookUpTransfer = (
  account: Account,
  { direction, id }: TransferRecord,
): Promise<Sighting | TransferProblem> =>
  run(
    withSession(account, (token) =>
      Effect.gen(function* () {
        const transfer = yield* readTransfer(token, id);
        const { progress, hash } = transfer;

        const arrived =
          direction === "deposit" && progress === "completed" && hash
            ? yield* arrival(account, hash)
            : null;

        return { ...transfer, arrived };
      }),
    ),
  );

export const signWithdrawal = (
  account: Account,
  id: string,
  withdrawal: Withdrawal,
) =>
  run(
    Effect.gen(function* () {
      const trader = yield* traderOf(account);
      const signed = yield* trader.signWithdrawal(withdrawal);

      const body = yield* encodeWithdrawal({
        requestId: crypto.randomUUID(),
        ...signed,
      });

      return yield* Effect.promise(() => keepSigned(account, id, body));
    }),
  );

const deliverStored = async (account: Account, id: string, body: string) => {
  const stored = await storedTransfer(account);

  return stored?.id === id && stored.signed === body && !stored.hash
    ? deliver(account, id, body)
    : stored;
};

const deliver = (account: Account, id: string, body: string) =>
  run(
    Effect.gen(function* () {
      const { authorization } = yield* decodeWithdrawal(body);

      const followed = yield* followSubmission({
        route: "withdrawal",
        body,
        read: (hash) => landedWithdrawal(hash, authorization),
        wasSubmitted: true,
      });

      if ("error" in followed || !followed.landed.successful) {
        yield* Effect.promise(() => dropSigned(account, id, body));

        return { problem: "unsent" } as const;
      }

      return yield* Effect.promise(() => keepHash(account, id, followed.hash));
    }),
  );

export function sendWithdrawal(account: Account, id: string, body: string) {
  const underway = sending.get(body);

  if (underway) return underway;

  const sent = whileSending(account, () =>
    deliverStored(account, id, body),
  ).finally(() => sending.delete(body));

  sending.set(body, sent);

  return sent;
}

export { clearTransfer, keepFormSent, storedTransfer } from "./record";
