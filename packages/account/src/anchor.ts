import { Data, Effect, Option, Schema } from "effect";

import { parseDollars } from "./dollars.ts";
import { ANCHOR_DOMAIN } from "./web-auth.ts";
import { ANCHOR_CASHIER, Withdrawal } from "./withdrawal.ts";

const ANCHOR_URL = `https://${ANCHOR_DOMAIN}`;

const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const REQUEST_LIMIT = "12 seconds";

export class AnchorUnavailable extends Data.TaggedError("AnchorUnavailable")<{
  readonly request: string;
}> {}

export class AnchorSignedOut extends Data.TaggedError("AnchorSignedOut")<{}> {}

export const Direction = Schema.Literals(["deposit", "withdraw"]);

export type Direction = typeof Direction.Type;

export const Page = Schema.String.check(
  Schema.isPattern(/^https:\/\/([a-z0-9-]+\.)*stellar\.org[/?]/),
);

const Challenge = Schema.Struct({ authorization_entries: Schema.String });

const Session = Schema.Struct({ token: Schema.NonEmptyString });

const Started = Schema.Struct({ id: Schema.NonEmptyString, url: Page });

const USDC = `stellar:USDC:${USDC_ISSUER}` as const;

const DollarAsset = Schema.Literals(["iso4217:USD", USDC]);

const Limits = Schema.Struct({
  enabled: Schema.Literal(true),
  min_amount: Schema.Finite,
  max_amount: Schema.Finite,
});

const Info = Schema.Struct({
  deposit: Schema.Struct({ USDC: Limits }),
  withdraw: Schema.Struct({ USDC: Limits }),
});

const Status = Schema.Literals([
  "incomplete",
  "pending_user_transfer_start",
  "pending_user_transfer_complete",
  "pending_external",
  "pending_anchor",
  "on_hold",
  "pending_stellar",
  "pending_trust",
  "pending_user",
  "completed",
  "refunded",
  "expired",
  "no_market",
  "too_small",
  "too_large",
  "error",
]);

const Transaction = Schema.Struct({
  transaction: Schema.Struct({
    status: Status,
    more_info_url: Schema.optionalKey(Page),
    amount_in: Schema.optionalKey(Schema.String),
    amount_in_asset: Schema.optionalKey(DollarAsset),
    amount_out: Schema.optionalKey(Schema.String),
    amount_out_asset: Schema.optionalKey(DollarAsset),
    stellar_transaction_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
    withdraw_anchor_account: Schema.optionalKey(Schema.String),
    withdraw_memo: Schema.optionalKey(Schema.String),
    withdraw_memo_type: Schema.optionalKey(Schema.String),
  }),
});

const PROGRESS = {
  incomplete: "form",
  pending_user_transfer_start: "payment",
  pending_user: "attention",
  pending_user_transfer_complete: "moving",
  pending_external: "moving",
  pending_anchor: "moving",
  on_hold: "moving",
  pending_stellar: "moving",
  pending_trust: "moving",
  completed: "completed",
  refunded: "refunded",
  expired: "failed",
  no_market: "failed",
  too_small: "failed",
  too_large: "failed",
  error: "failed",
} as const satisfies Record<typeof Status.Type, string>;

export type AnchorProgress = (typeof PROGRESS)[keyof typeof PROGRESS];

export interface AnchorTransfer {
  readonly progress: AnchorProgress;
  readonly sent: bigint | null;
  readonly received: bigint | null;
  readonly details: string | undefined;
  readonly hash: string | undefined;
  readonly withdrawal: Withdrawal | undefined;
}

export const requestChallenge = (account: string) =>
  ask(
    "sep45/auth?" +
      new URLSearchParams({ account, home_domain: ANCHOR_DOMAIN }).toString(),
    Challenge,
  ).pipe(Effect.map((answer) => answer.authorization_entries));

export const openSession = (authorization_entries: string) =>
  ask("sep45/auth", Session, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ authorization_entries }),
  }).pipe(Effect.map(({ token }) => token));

export const readLimits = (direction: Direction) =>
  ask("sep24/info", Info).pipe(
    Effect.map((info) => ({
      least: info[direction].USDC.min_amount,
      most: info[direction].USDC.max_amount,
    })),
  );

export function startTransfer(
  token: string,
  account: string,
  direction: Direction,
  lang: string,
) {
  const body = new FormData();

  body.set("asset_code", "USDC");
  body.set("asset_issuer", USDC_ISSUER);
  body.set("account", account);
  body.set("lang", lang);

  return ask(`sep24/transactions/${direction}/interactive`, Started, {
    method: "POST",
    headers: bearer(token),
    body,
  });
}

export const readTransfer = Effect.fn("readTransfer")(function* (
  token: string,
  id: string,
) {
  const { transaction } = yield* ask(
    "sep24/transaction?" + new URLSearchParams({ id }).toString(),
    Transaction,
    { headers: bearer(token) },
  );

  return {
    progress: PROGRESS[transaction.status],
    sent: parseDollars(transaction.amount_in ?? ""),
    received: parseDollars(transaction.amount_out ?? ""),
    details: transaction.more_info_url,
    hash: transaction.stellar_transaction_id ?? undefined,
    withdrawal: Option.getOrUndefined(withdrawalIn(transaction)),
  } satisfies AnchorTransfer;
});

function withdrawalIn({
  amount_in = "",
  amount_in_asset,
  withdraw_anchor_account,
  withdraw_memo,
  withdraw_memo_type,
}: (typeof Transaction.Type)["transaction"]) {
  const amount = parseDollars(amount_in);

  return withdraw_anchor_account === ANCHOR_CASHIER &&
    withdraw_memo_type === "id" &&
    amount_in_asset === USDC &&
    amount !== null
    ? Schema.decodeUnknownOption(Withdrawal)({
        memo: withdraw_memo,
        amount: String(amount),
      })
    : Option.none();
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

const ask = Effect.fn("askAnchor")(function* <S extends Schema.Top>(
  path: string,
  schema: S,
  init: RequestInit = {},
) {
  const unavailable = new AnchorUnavailable({
    request: path.split("?")[0] ?? path,
  });

  const { status, body } = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${ANCHOR_URL}/${path}`, {
        ...init,
        cache: "no-store",
        credentials: "omit",
        signal,
      });

      return { status: response.status, body: await response.text() };
    },
    catch: () => unavailable,
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_LIMIT,
      orElse: () => Effect.fail(unavailable),
    }),
  );

  if (status === 401 || status === 403) return yield* new AnchorSignedOut();

  return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(body).pipe(
    Effect.mapError(() => unavailable),
  );
});
