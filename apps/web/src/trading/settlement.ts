import { Ledger } from "@delfos/account/ledger";
import { landedTrade } from "@delfos/account/trade";
import {
  type Rejection,
  SponsorshipAnswer,
  TradeBody,
} from "@delfos/relayer/answer";
import { Effect, Match, Option, Schedule, Schema } from "effect";

import type { Problem } from "./failures";
import { post, type PostRoute } from "./passkey";

export type SignedTrade = typeof TradeBody.Type;

export type Settled = { hash: string; ledger: number; output: bigint };

const encode = Schema.encodeSync(Schema.fromJsonString(TradeBody));

const maybeSent = SponsorshipAnswer.cases.Pending.make({});

const isSent = SponsorshipAnswer.isAnyOf(["Pending", "Settled", "Failed"]);

type OwnerRoute = Extract<PostRoute, "trade" | "withdrawal">;

const submit = (route: OwnerRoute, body: string) =>
  Effect.tryPromise(() => post(route, body)).pipe(
    Effect.orElseSucceed(() => maybeSent),
  );

const landing = <A, E>(
  read: Effect.Effect<Option.Option<A>, E, Ledger>,
): Effect.Effect<Option.Option<A>, never, Ledger> =>
  read.pipe(
    Effect.orElseSucceed(() => Option.none<A>()),
    Effect.repeat({
      until: Option.isSome,
      schedule: Schedule.spaced("1 second"),
      times: 4,
    }),
  );

const unsent = (answer: SponsorshipAnswer): Problem => ({
  error: Match.value(answer).pipe(
    Match.tag("Busy", () => "busy" as const),
    Match.tag("Expired", () => "late" as const),
    Match.tag("Refused", () => "moved" as const),
    Match.tag("Rejected", () => "failed" as const),
    Match.orElse(() => "paused" as const),
  ),
});

const isLapsed = SponsorshipAnswer.isAnyOf(["Expired", "Refused"]);

const lasting = new Set<Rejection>([
  "account",
  "assertion",
  "authorization",
  "schema",
  "terms",
]);

const isOver = (answer: SponsorshipAnswer) =>
  isLapsed(answer) ||
  (SponsorshipAnswer.guards.Rejected(answer) && lasting.has(answer.reason));

export const followSubmission = Effect.fn("followSubmission")(function* <A, E>({
  route,
  body,
  read,
  onSent = () => {},
  wasSubmitted = false,
}: {
  route: OwnerRoute;
  body: string;
  read: (hash: string) => Effect.Effect<Option.Option<A>, E, Ledger>;
  onSent?: () => void;
  wasSubmitted?: boolean;
}) {
  let maybeSubmitted = wasSubmitted;
  let hash: string | undefined;

  while (true) {
    const answer = yield* submit(route, body);

    if (isSent(answer)) {
      maybeSubmitted = true;
      hash = answer.hash ?? hash;
    } else if (!maybeSubmitted || isOver(answer)) return unsent(answer);

    if (hash === undefined) {
      yield* Effect.sleep("5 seconds");
      continue;
    }

    onSent();
    const landed = yield* landing(read(hash));

    if (Option.isSome(landed)) return { hash, landed: landed.value };
  }
});

const settle = Effect.fn("settle")(function* (
  signed: SignedTrade,
  onSent: () => void,
) {
  const followed = yield* followSubmission({
    route: "trade",
    body: encode(signed),
    read: (hash) => landedTrade(hash, signed),
    onSent,
  });

  if ("error" in followed) return followed;

  const { hash, landed } = followed;
  const { ledger, output } = landed;

  return output === null
    ? ({ error: "failed" } satisfies Problem)
    : ({ hash, ledger, output } satisfies Settled);
});

export const settleTrade = (
  signed: SignedTrade,
  onSent: () => void,
): Promise<Settled | Problem> =>
  settle(signed, onSent).pipe(
    Effect.provide(Ledger.testnet),
    Effect.runPromise,
  );
