import type { CreationClaim, Passkey } from "@delfos/account/creation";
import { Context, Effect, Layer, type Option } from "effect";

import { type JournalUnavailable, OnboardingClosed } from "./errors.ts";

export class Onboarding extends Context.Service<
  Onboarding,
  {
    registration(
      registrationId: string,
    ): Effect.Effect<
      Option.Option<Passkey>,
      OnboardingClosed | JournalUnavailable
    >;
    creation(
      account: string,
    ): Effect.Effect<
      Option.Option<CreationClaim>,
      OnboardingClosed | JournalUnavailable
    >;
  }
>()("@delfos/relayer/Onboarding") {
  static readonly closed = Layer.succeed(
    Onboarding,
    Onboarding.of({
      registration: () => Effect.fail(new OnboardingClosed()),
      creation: () => Effect.fail(new OnboardingClosed()),
    }),
  );
}
