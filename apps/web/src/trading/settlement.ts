import { Ledger } from "@delfos/account/ledger";
import { landedTrade, type TradeIntent } from "@delfos/account/trade";
import { SponsorshipAnswer, TradeBody } from "@delfos/relayer/answer";
import { Effect, Match, Option, Schedule, Schema } from "effect";

import type { Problem } from "./failures";
import { post } from "./passkey";

export type SignedTrade = typeof TradeBody.Type;

export type Settled = { hash: string; ledger: number };

const encode = Schema.encodeSync(Schema.fromJsonString(TradeBody));

const maybeSent = SponsorshipAnswer.cases.Pending.make({});

const isSent = SponsorshipAnswer.isAnyOf(["Pending", "Settled", "Failed"]);

const submit = (body: string) =>
  Effect.tryPromise(() => post("trade", body)).pipe(
    Effect.orElseSucceed(() => maybeSent),
  );

const landing = (hash: string, intent: TradeIntent) =>
  landedTrade(hash, intent).pipe(
    Effect.orElseSucceed(() => Option.none()),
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

const settle = Effect.fn("settle")(function* (
  signed: SignedTrade,
  onSent: (hash: string) => void,
) {
  const body = encode(signed);

  while (true) {
    const answer = yield* submit(body);

    if (!isSent(answer)) return unsent(answer);

    if (answer.hash === undefined) {
      yield* Effect.sleep("5 seconds");
      continue;
    }

    const { hash } = answer;
    onSent(hash);
    const landed = yield* landing(hash, signed.intent);

    if (Option.isNone(landed)) continue;

    const { successful, ledger } = landed.value;

    return successful
      ? ({ hash, ledger } satisfies Settled)
      : ({ error: "failed" } satisfies Problem);
  }
});

export const settleTrade = (
  signed: SignedTrade,
  onSent: (hash: string) => void,
): Promise<Settled | Problem> =>
  settle(signed, onSent).pipe(
    Effect.provide(Ledger.testnet),
    Effect.runPromise,
  );
