import { Ledger } from "@delfos/account/ledger";
import { type LandedTrade, landedTrade } from "@delfos/account/trade";
import { SponsorshipAnswer, TradeBody } from "@delfos/relayer/answer";
import { Effect, Match, Option, Schedule, Schema } from "effect";

import type { Problem } from "./failures";
import { post } from "./passkey";

export type SignedTrade = typeof TradeBody.Type;

export type Settled = { hash: string; ledger: number; output: bigint };

const encode = Schema.encodeSync(Schema.fromJsonString(TradeBody));

const maybeSent = SponsorshipAnswer.cases.Pending.make({});

const isSent = SponsorshipAnswer.isAnyOf(["Pending", "Settled", "Failed"]);

const submit = (body: string) =>
  Effect.tryPromise(() => post("trade", body)).pipe(
    Effect.orElseSucceed(() => maybeSent),
  );

const landing = (hash: string, signed: SignedTrade) =>
  landedTrade(hash, signed).pipe(
    Effect.orElseSucceed(() => Option.none<LandedTrade>()),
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

const settle = Effect.fn("settle")(function* (
  signed: SignedTrade,
  onSent: () => void,
) {
  const body = encode(signed);
  let maybeSubmitted = false;
  let hash: string | undefined;

  while (true) {
    const answer = yield* submit(body);

    if (isSent(answer)) {
      maybeSubmitted = true;
      hash = answer.hash ?? hash;
    } else if (!maybeSubmitted || isLapsed(answer)) return unsent(answer);

    if (hash === undefined) {
      yield* Effect.sleep("5 seconds");
      continue;
    }

    onSent();
    const landed = yield* landing(hash, signed);

    if (Option.isNone(landed)) continue;

    const { ledger, output } = landed.value;

    return output === null
      ? ({ error: "failed" } satisfies Problem)
      : ({ hash, ledger, output } satisfies Settled);
  }
});

export const settleTrade = (
  signed: SignedTrade,
  onSent: () => void,
): Promise<Settled | Problem> =>
  settle(signed, onSent).pipe(
    Effect.provide(Ledger.testnet),
    Effect.runPromise,
  );
