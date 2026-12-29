import {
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
  type TransferRecord,
} from "./record";

const PAGE_LIFETIME = 540_000;

export type TransferFailure =
  | "cancelled"
  | "signing"
  | "unsent"
  | "unreachable"
  | "signed-out";

export type TransferProblem = { problem: TransferFailure };

export type Sighting = AnchorTransfer & { arrived: bigint | null };

class NoSession extends Data.TaggedError("NoSession")<{}> {}

const WithdrawalText = Schema.fromJsonString(WithdrawalBody);

const encodeWithdrawal = Schema.encodeEffect(WithdrawalText);

const decodeWithdrawal = Schema.decodeEffect(WithdrawalText);

const signedLocally = new Set<string>();

const sending = new Map<string, ReturnType<typeof deliver>>();

const reasons = new Map<string | undefined, TransferFailure>([
  ["cancelled", "cancelled"],
  ["signing", "signing"],
  ["refused", "unsent"],
]);

type Fault = { readonly _tag: string; readonly reason?: string };

const failureOf = ({ reason }: Fault): TransferFailure =>
  reasons.get(reason) ?? "unreachable";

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

export const signInAgain = (account: Account) =>
  run(Effect.as(openAnchorSession(account), null));

export const limitsOf = (direction: Direction) => run(readLimits(direction));

export const beginTransfer = (account: Account, direction: Direction) =>
  run(
    Effect.gen(function* () {
      const start = (token: string) =>
        startTransfer(token, account, direction, getLocale());

      const known = yield* session(account);

      const resumed: Effect.Effect<
        Effect.Success<ReturnType<typeof start>>,
        Effect.Error<ReturnType<typeof start>> | NoSession
      > = known ? start(known) : Effect.fail(new NoSession());

      const { id, url } = yield* resumed.pipe(
        Effect.catchTag(["AnchorSignedOut", "NoSession"], () =>
          Effect.flatMap(openAnchorSession(account), start),
        ),
      );

      const record: TransferRecord = {
        direction,
        id,
        page: url,
        pageOpensUntil: Date.now() + PAGE_LIFETIME,
      };

      yield* Effect.promise(() => storeTransfer(account, record));

      return record;
    }),
  );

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
    Effect.gen(function* () {
      const token = yield* session(account);

      if (!token) return { problem: "signed-out" } as const;

      const transfer = yield* readTransfer(token, id);
      const { progress, hash } = transfer;

      const arrived =
        direction === "deposit" && progress === "completed" && hash
          ? yield* arrival(account, hash)
          : null;

      return { ...transfer, arrived };
    }).pipe(
      Effect.catchTag("AnchorSignedOut", () =>
        Effect.promise(() => clearSession(account)).pipe(
          Effect.as({ problem: "signed-out" } as const),
        ),
      ),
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

      signedLocally.add(body);

      return yield* Effect.promise(() => keepSigned(account, id, body));
    }),
  );

const deliver = (account: Account, id: string, body: string) =>
  run(
    Effect.gen(function* () {
      const { authorization } = yield* decodeWithdrawal(body);

      const followed = yield* followSubmission({
        route: "withdrawal",
        body,
        read: (hash) => landedWithdrawal(hash, authorization),
        wasSubmitted: !signedLocally.delete(body),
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

  const sent = deliver(account, id, body).finally(() => sending.delete(body));

  sending.set(body, sent);

  return sent;
}

export { clearTransfer, storedTransfer } from "./record";
