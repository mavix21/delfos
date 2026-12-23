import { CreationClaim } from "@delfos/account/creation";
import { Ledger } from "@delfos/account/ledger";
import { Submission } from "@delfos/account/submission";
import {
  SubmissionConfig,
  SubmissionRequest,
} from "@delfos/account/sponsored-operation";
import {
  accountCreation,
  authorized,
  creation,
  derived,
  ownerSigned,
  trade,
  treasury,
} from "@delfos/account/test/submissions";
import { market, marketCall, NOW, RP_ID } from "@delfos/account/test/trades";
import { assert } from "@effect/vitest";
import { Networks } from "@stellar/stellar-sdk";
import {
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { SponsorshipAnswer } from "../answer.ts";
import { databaseLayer } from "../database.ts";
import { SponsorshipGate } from "../gate/gate.ts";
import type { WorkerEnv } from "../gate/settings.ts";
import { type Capability, DAILY_FEE_CEILING, Journal } from "../journal.ts";
import { Onboarding } from "../onboarding.ts";
import { Relayer } from "../relayer.ts";
import { RequestSeal } from "../request-seal.ts";
import { SponsorQueue } from "../sponsor-queue.ts";
import { Sponsorship } from "../sponsorship.ts";
import { relayerWorld, settings } from "./world.ts";

const LOCAL_ORIGIN = "http://localhost:5173";

export const REGISTRATION = "8d5c1a52-3f3e-4c0e-9f43-0b8f7f3f1f10";

const FUNDING = "3b1f7c0a-6a55-4c39-8d0e-5a1c2f9b7e21";

export const order = {
  market,
  action: "buy",
  outcome: "Yes",
  amount: trade("buy").intent.amount,
};

const DAY = new Date(Number(NOW) * 1_000).toISOString().slice(0, 10);

const admitted = Layer.succeed(
  Onboarding,
  Onboarding.of({
    registration: (id) =>
      Effect.succeed(
        id === REGISTRATION
          ? Option.some(
              Schema.decodeSync(SubmissionRequest.cases.AccountCreation)(
                accountCreation,
              ),
            )
          : Option.none(),
      ),
    creation: (account) =>
      Effect.succeed(
        account === derived.account
          ? Option.some(Schema.decodeSync(CreationClaim)(creation))
          : Option.none(),
      ),
    fundingJob: (account) =>
      Effect.succeedSome({ account, requestId: FUNDING }),
    unpaidJob: Effect.succeedNone,
  }),
);

const Answer = Schema.fromJsonString(SponsorshipAnswer);

export interface Visit {
  readonly ip?: string;
  readonly headers?: Record<string, string>;
  readonly env?: WorkerEnv;
}

interface QuoteChanges {
  readonly requestId?: string;
  readonly account?: string;
  readonly order?: typeof order;
  readonly fee?: string;
}

export interface SignedTrade {
  readonly record: string;
  readonly intent: Omit<ReturnType<typeof trade>["intent"], never>;
  readonly authorization: string;
}

export function gateWorld() {
  const world = relayerWorld();

  const env = (): WorkerEnv => ({
    DATABASE_URL: world.databaseUrl,
    SPONSOR_SECRET: Redacted.value(settings.keys.sponsor),
    TREASURY_SECRET: Redacted.value(settings.keys.treasury),
    ENVELOPE_KEY: Redacted.value(settings.envelopeKey),
    RELYING_PARTY_ID: RP_ID,
  });

  const open = ({ fixture = true, acceptsLocalhost = false } = {}) => {
    const origin = acceptsLocalhost ? LOCAL_ORIGIN : "https://" + RP_ID;

    const gate = new SponsorshipGate({
      ledger: Ledger.testnet,
      ...(fixture && { onboarding: admitted }),
      acceptsLocalhost,
    });

    const exchange = Effect.fn("exchange")(function* (
      request: Request,
      workerEnv: WorkerEnv,
    ) {
      const response = yield* gate.fetch(request, workerEnv);
      const text = yield* Effect.promise(() => response.text());

      return { response, answer: yield* Schema.decodeEffect(Answer)(text) };
    });

    const visit = Effect.fn("visit")(function* ({
      ip = "203.0.113.7",
      env: visited = env(),
    }: Visit = {}) {
      const entry = yield* exchange(
        new Request(`${origin}/api/sponsorship/browser`, {
          headers: { "CF-Connecting-IP": ip },
        }),
        visited,
      );

      assert(SponsorshipAnswer.guards.Browser(entry.answer));

      const { csrfToken } = entry.answer;

      let cookie = cookieOf(entry.response) ?? "";

      const post = Effect.fn("post")(function* (
        route: "quote" | "trade" | "registration" | "sign-in",
        body: BodyInit,
        { headers = {}, env: workerEnv = visited }: Visit = {},
      ) {
        const init = {
          method: "POST",
          body,
          duplex: "half",
          headers: {
            "CF-Connecting-IP": ip,
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
            Cookie: cookie,
            Origin: origin,
            ...headers,
          },
        };

        const { response, answer } = yield* exchange(
          new Request(`${origin}/api/sponsorship/${route}`, init),
          workerEnv,
        );

        cookie = cookieOf(response) ?? cookie;

        return answer;
      });

      const quote = (changes: QuoteChanges = {}, options?: Visit) =>
        post(
          "quote",
          JSON.stringify({
            requestId: crypto.randomUUID(),
            account: derived.account,
            order,
            ...changes,
          }),
          options,
        );

      const signed = Effect.fn("signed")(function* (nonce: bigint) {
        const quoted = yield* quote();

        assert(SponsorshipAnswer.guards.Quoted(quoted));
        world.chain.record = (call) => [authorized(marketCall(call), nonce)];

        const { authorization } = yield* ownerSigned();

        return {
          record: quoted.record,
          intent: trade("buy").intent,
          authorization,
        };
      });

      return {
        post,
        quote,
        signed,
        submit: (body: SignedTrade, options?: Visit) =>
          post("trade", JSON.stringify(body), options),
      };
    });

    const unsettled = (account: string) =>
      exchange(
        new Request(
          `${origin}/api/sponsorship/unsettled?account=${encodeURIComponent(account)}`,
        ),
        env(),
      ).pipe(Effect.map(({ answer }) => answer));

    const introduce = (workerEnv: WorkerEnv) =>
      exchange(
        new Request(`${LOCAL_ORIGIN}/api/sponsorship/browser`),
        workerEnv,
      ).pipe(Effect.map(({ answer }) => answer._tag));

    return {
      visit,
      introduce,
      unsettled,
      report: gate.report(env()),
      fundUnpaid: gate.fundUnpaid(env()),
    };
  };

  const shared = Layer.suspend(() =>
    Layer.mergeAll(Journal.layer(DAILY_FEE_CEILING), SponsorQueue.layer).pipe(
      Layer.provide(databaseLayer(Redacted.make(world.databaseUrl))),
    ),
  );

  return Object.assign(world, {
    env,
    open,
    internal: <A, E>(
      use: (
        sponsorship: Sponsorship["Service"],
      ) => Effect.Effect<A, E, RequestSeal>,
    ) =>
      Effect.suspend(() =>
        Sponsorship.pipe(
          Effect.flatMap(use),
          Effect.provide(
            Layer.merge(
              Sponsorship.layer(
                Schema.decodeSync(SubmissionConfig)(settings.submission)
                  .release,
              ).pipe(
                Layer.provide([
                  Relayer.layer(settings),
                  SponsorQueue.layer,
                  admitted,
                  Submission.layer(settings.submission),
                ]),
                Layer.provide([
                  Ledger.testnet,
                  databaseLayer(Redacted.make(world.databaseUrl)),
                ]),
              ),
              RequestSeal.layer(settings.envelopeKey),
            ),
          ),
        ),
      ),
    setPaused: (capability: Capability, paused: boolean) =>
      Journal.pipe(
        Effect.flatMap((journal) => journal.setPaused(capability, paused)),
        Effect.provide(shared),
      ),
    expireTickets: world.query(
      (sql) => sql`update sponsor_queue set held_until = 'epoch'`,
    ),
    lapseTickets: world.query(
      (sql) => sql`update sponsor_queue set held_until = now()`,
    ),
    untilBlocked: world
      .query(
        (sql) => sql`
          select from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `,
      )
      .pipe(Effect.repeat({ until: (blocked) => blocked.length > 0 })),
    untilWaiting: (count: number) =>
      SponsorQueue.pipe(
        Effect.flatMap(({ length }) => length),
        Effect.repeat({ until: ({ waiting }) => waiting === count }),
        Effect.provide(shared),
      ),
    payCredits: (count: number) =>
      world.query(
        (sql) =>
          sql`
          with earlier as (
            insert into sponsored_request (network, account, request_id, intent_hash)
            select ${Networks.TESTNET}, 'earlier', gen_random_uuid(), ''
            from generate_series(1, ${count})
            returning network, account, request_id
          )
          insert into sponsored_envelope (
            hash, network, account, request_id, purpose, payer, sequence, fee,
            valid_until, outcome, ledger, charged, charged_on
          )
          select request_id, network, account, request_id, 'Operation', ${treasury},
            -row_number() over (), 1, 1, 'Succeeded', 1, 1, ${DAY}::date
          from earlier
        `,
      ),
    spendDailyBudget: world.query(
      (sql) =>
        sql`update sponsored_envelope set fee = ${DAILY_FEE_CEILING}, charged = ${DAILY_FEE_CEILING}`,
    ),
    passAfterAsleep: (fibers: number, seconds: number, passed = seconds) =>
      TestClock.testClockWith((clock) =>
        Effect.sync(() => {
          const { timestamp, sleeps } = clock.stateUnsafe();

          return sleeps.filter(
            ([wakesAt]) => wakesAt === timestamp + seconds * 1_000,
          ).length;
        }).pipe(
          Effect.tap(() => nextTurn),
          Effect.repeat({ until: (asleep) => asleep >= fibers }),
          Effect.andThen(clock.adjust(passed * 1_000)),
        ),
      ),
    whileLocked: <A, E, R>(
      table: "fee_budget" | "payer_claim" | "sponsor_queue",
      work: Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const locked = yield* Deferred.make<void>();

        const holder = yield* Effect.forkChild(
          world.query((sql) =>
            sql.withTransaction(
              sql`lock table ${sql(table)} in exclusive mode`.pipe(
                Effect.andThen(Deferred.succeed(locked, undefined)),
                Effect.andThen(Effect.never),
              ),
            ),
          ),
        );

        yield* Deferred.await(locked);

        return yield* Effect.ensuring(work, Fiber.interrupt(holder));
      }),
  });
}

const nextTurn = Effect.promise(
  () => new Promise<void>((resolve) => setImmediate(resolve)),
);

function cookieOf(response: Response) {
  return response.headers.get("Set-Cookie")?.split(";")[0];
}

export type Visitor = Effect.Success<
  ReturnType<ReturnType<ReturnType<typeof gateWorld>["open"]>["visit"]>
>;
