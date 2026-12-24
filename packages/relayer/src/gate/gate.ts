import type { Ledger } from "@delfos/account/ledger";
import { ContractId, isRelyingPartyOrigin } from "@delfos/account/release";
import { SubmissionRequest } from "@delfos/account/sponsored-operation";
import { Submission } from "@delfos/account/submission";
import { TradeIntent, TradeOrder } from "@delfos/account/trade";
import { Effect, Layer, Option, Schema, Semaphore } from "effect";
import type { SqlClient } from "effect/sql/SqlClient";

import {
  RegistrationRequest,
  SignInRequest,
  SponsorshipAnswer,
} from "../answer.ts";
import { answerFailure, busy, unavailable } from "../answering.ts";
import { databaseLayer } from "../database.ts";
import { RequestRejected } from "../errors.ts";
import { Journal } from "../journal.ts";
import { Onboarding } from "../onboarding.ts";
import { openQuote } from "../quote-record.ts";
import { Relayer, RequestId, type SponsorshipRequest } from "../relayer.ts";
import { RequestSeal } from "../request-seal.ts";
import { sharedCapacity } from "../shared-capacity.ts";
import { SponsorQueue } from "../sponsor-queue.ts";
import { requestFor, Sponsorship } from "../sponsorship.ts";
import { readBody } from "./body.ts";
import { answerWithin } from "./deadline.ts";
import {
  type Browser,
  browserCookie,
  csrfToken,
  hasCsrfToken,
  isSameOrigin,
  newBrowser,
  recognizeBrowser,
  standingCookie,
} from "./browser.ts";
import { register } from "./registration.ts";
import { type GateReply, respond } from "./respond.ts";
import { type GateSettings, readSettings, type WorkerEnv } from "./settings.ts";
import { signIn } from "./sign-in.ts";
import { SourceTraffic, sourceOf } from "./source-traffic.ts";
import { type Pool, Tally } from "./tally.ts";

export const SPONSORSHIP_PATH = "/api/sponsorship/";

const CONCURRENT_QUOTES = 32;

const CONCURRENT_TRADES = 16;

const CONCURRENT_RETURNS = 32;

const QUOTE_LIMIT = "12 seconds";

const TRADE_LIMIT = "45 seconds";

const ROUTE_METHODS = {
  browser: "GET",
  quote: "POST",
  trade: "POST",
  registration: "POST",
  "sign-in": "POST",
  owner: "GET",
  unsettled: "GET",
} as const;

const Route = Schema.Literals([
  "browser",
  "quote",
  "trade",
  "registration",
  "sign-in",
  "owner",
  "unsettled",
]);

const { Pending, Rejected, Unavailable } = SponsorshipAnswer.cases;

const QuoteBody = Schema.Struct({
  requestId: RequestId,
  account: ContractId,
  order: TradeOrder,
});

const TradeBody = Schema.Struct({
  record: Schema.String,
  intent: TradeIntent,
  authorization: Schema.String,
});

const maybeSent = Pending.make({});

interface VerifiedTrade {
  readonly request: SponsorshipRequest;
  readonly account: string;
  readonly expiresAt: bigint;
}

export interface GateServices {
  readonly ledger: Layer.Layer<Ledger>;
  readonly onboarding?: Layer.Layer<Onboarding, never, SqlClient>;
  readonly acceptsLocalhost: boolean;
}

export class SponsorshipGate {
  readonly #services: GateServices;
  readonly #traffic = new SourceTraffic();
  readonly #tally = new Tally();
  readonly #registrations = Semaphore.makeUnsafe(8);
  readonly #quotes = Semaphore.makeUnsafe(CONCURRENT_QUOTES);
  readonly #trades = Semaphore.makeUnsafe(CONCURRENT_TRADES);
  readonly #returns = Semaphore.makeUnsafe(CONCURRENT_RETURNS);
  readonly #submitting = new Set<string>();
  #hasCreated = false;
  #settings: Option.Option<GateSettings> | undefined;

  constructor(services: GateServices) {
    this.#services = services;
  }

  readonly fetch = (request: Request, env: WorkerEnv) =>
    this.#reply(request, env).pipe(
      Effect.catch(({ _tag }) =>
        Effect.map(unavailable(_tag), (answer) => ({ answer })),
      ),
      Effect.tap(({ answer }) => Effect.sync(() => this.#tally.answer(answer))),
      Effect.flatMap(respond),
    );

  readonly report = Effect.fn("report")(
    { self: this },
    function* (env: WorkerEnv) {
      if (!this.#tally.startReport()) return;

      yield* Effect.sleep("10 seconds");

      const settings = yield* this.#settingsOf(env);
      const { answers, admitted } = this.#tally.finishReport();

      const readCapacity = Effect.fromOption(settings).pipe(
        Effect.flatMap(({ databaseUrl, dailyFeeBudget }) =>
          Effect.provide(
            sharedCapacity,
            Layer.merge(Journal.layer(dailyFeeBudget), SponsorQueue.layer).pipe(
              Layer.provide(databaseLayer(databaseUrl)),
            ),
          ),
        ),
        Effect.orElseSucceed(() => "unreadable" as const),
        answerWithin("10 seconds", Effect.succeed("unreadable" as const)),
      );

      yield* Effect.logInfo("Sponsorship health").pipe(
        Effect.annotateLogs({
          answers,
          ...(admitted && { capacity: yield* readCapacity }),
        }),
      );
    },
  );

  readonly fundUnpaid = Effect.fn("fundUnpaid")(
    { self: this },
    function* (env: WorkerEnv) {
      if (!this.#hasCreated) return;

      this.#hasCreated = false;

      const settings = yield* this.#settingsOf(env);

      if (Option.isNone(settings)) return;

      yield* Sponsorship.pipe(
        Effect.flatMap(({ fundUnpaid }) => fundUnpaid),
        Effect.provide(this.#sponsorship(settings.value)),
        Effect.catch(({ _tag }) => unavailable(_tag)),
      );
    },
  );

  readonly #reply = Effect.fn("reply")(
    { self: this },
    function* (request: Request, env: WorkerEnv) {
      const path = new URL(request.url).pathname;

      const route = Schema.decodeUnknownOption(Route)(
        path.slice(SPONSORSHIP_PATH.length),
      );

      if (Option.isNone(route)) {
        return { answer: Rejected.make({ reason: "route" }) };
      }

      if (request.method !== ROUTE_METHODS[route.value]) {
        return { answer: Rejected.make({ reason: "method" }) };
      }

      const settings = yield* this.#settingsOf(env);

      if (Option.isNone(settings)) return { answer: Unavailable.make({}) };

      if (
        !isRelyingPartyOrigin(
          settings.value.release,
          new URL(request.url).origin,
        )
      ) {
        return { answer: Rejected.make({ reason: "origin" }) };
      }

      return yield* this.#answer(route.value, request, settings.value).pipe(
        Effect.provide(
          Layer.mergeAll(
            RequestSeal.layer(settings.value.envelopeKey),
            Submission.layer(settings.value.submission).pipe(
              Layer.provide(this.#services.ledger),
            ),
          ),
        ),
      );
    },
  );

  readonly #answer = Effect.fn("answer")(
    { self: this },
    function* (
      route: typeof Route.Type,
      request: Request,
      settings: GateSettings,
    ) {
      if (route === "browser") return yield* introduceBrowser(request);

      const browser = yield* recognizeBrowser(request);

      if (
        route === "registration" ||
        route === "sign-in" ||
        route === "owner" ||
        route === "unsettled"
      ) {
        const source = `${route} ${sourceOf(request)}`;

        const work = (
          route === "owner" || route === "unsettled"
            ? this.#remembered(route, request, settings)
            : verifyCaller(request, browser).pipe(
                Effect.flatMap(({ id }) =>
                  route === "registration"
                    ? this.#register(request, settings, id)
                    : this.#signIn(request, settings, id),
                ),
              )
        ).pipe(Effect.catch(answerFailure));

        const answer = yield* this.#traffic
          .within(source, work)
          .pipe(
            this.#unlessThrottled("source", busy),
            answerWithin(TRADE_LIMIT, unavailable("AccountTimeout")),
          );

        if (SponsorshipAnswer.guards.Rejected(answer))
          yield* this.#traffic.reject(source);

        if (SponsorshipAnswer.guards.Created(answer)) this.#hasCreated = true;

        return { answer };
      }

      const source = Option.match(
        Option.filter(browser, ({ inStanding }) => inStanding),
        {
          onNone: () => `source ${sourceOf(request)}`,
          onSome: ({ id }) => `browser ${id}`,
        },
      );

      const caller = verifyCaller(request, browser);

      const answer = yield* (
        route === "quote"
          ? this.#traffic
              .within(
                source,
                Effect.andThen(caller, this.#quote(request, settings)),
              )
              .pipe(this.#unlessThrottled("source", busy))
          : this.#traffic
              .within(source, Effect.andThen(caller, verifyTrade(request)))
              .pipe(
                Effect.flatMap(
                  Option.match({
                    onNone: () => Effect.succeedNone,
                    onSome: (trade) =>
                      Effect.asSome(this.#submit(trade, settings)),
                  }),
                ),
                this.#unlessThrottled("source", maybeSent),
              )
      ).pipe(Effect.catch(answerFailure));

      if (SponsorshipAnswer.guards.Rejected(answer)) {
        yield* this.#traffic.reject(source);
      }

      return {
        answer,
        ...(SponsorshipAnswer.guards.Quoted(answer) &&
          Option.isSome(browser) && {
            cookie: yield* standingCookie(browser.value),
          }),
      } satisfies GateReply;
    },
  );

  readonly #register = Effect.fn("answerRegistration")(
    { self: this },
    function* (request: Request, settings: GateSettings, browserId: string) {
      const body = yield* readBody(request, RegistrationRequest);
      const database = databaseLayer(settings.databaseUrl);

      return yield* register(
        body,
        settings,
        new URL(request.url).origin,
        browserId,
      ).pipe(
        Effect.provide([
          this.#sponsorship(settings, database),
          this.#services.ledger,
          database,
        ]),
        Effect.catchTags({
          SqlError: ({ _tag }) => unavailable(_tag),
          SchemaError: ({ _tag }) => unavailable(_tag),
          NotAdmitted: ({ _tag }) => unavailable(_tag),
          GateClosed: ({ _tag }) => unavailable(_tag),
          RelayerMisconfigured: ({ _tag }) => unavailable(_tag),
        }),
        this.#registrations.withPermitsIfAvailable(1),
        this.#unlessThrottled("registrations", busy),
      );
    },
  );

  readonly #signIn = Effect.fn("answerSignIn")(
    { self: this },
    function* (request: Request, settings: GateSettings, browserId: string) {
      const body = yield* readBody(request, SignInRequest);

      return yield* signIn(
        body,
        settings.release,
        new URL(request.url).origin,
        browserId,
      ).pipe(
        Effect.provide([
          this.#services.ledger,
          databaseLayer(settings.databaseUrl),
        ]),
        Effect.catchTags({
          SqlError: ({ _tag }) => unavailable(_tag),
          SchemaError: ({ _tag }) => unavailable(_tag),
        }),
        this.#returns.withPermitsIfAvailable(1),
        this.#unlessThrottled("returns", busy),
      );
    },
  );

  readonly #remembered = Effect.fn("answerRemembered")(
    { self: this },
    function* (
      route: "owner" | "unsettled",
      request: Request,
      settings: GateSettings,
    ) {
      const account = yield* Schema.decodeUnknownEffect(ContractId)(
        new URL(request.url).searchParams.get("account"),
      );

      return yield* Sponsorship.pipe(
        Effect.flatMap((sponsorship) => sponsorship[route](account)),
        Effect.provide(this.#sponsorship(settings)),
        Effect.catch(({ _tag }) => unavailable(_tag)),
        this.#returns.withPermitsIfAvailable(1),
        this.#unlessThrottled("returns", busy),
      );
    },
  );

  readonly #quote = Effect.fn("answerQuote")(
    { self: this },
    function* (request: Request, settings: GateSettings) {
      const body = yield* readBody(request, QuoteBody);

      return yield* Sponsorship.pipe(
        Effect.flatMap(({ quote }) =>
          quote(
            body,
            Effect.sync(() => this.#tally.admitted()),
          ),
        ),
        Effect.provide(this.#sponsorship(settings)),
        Effect.catch(({ _tag }) => unavailable(_tag)),
        this.#quotes.withPermitsIfAvailable(1),
        this.#unlessThrottled("quotes", busy),
        answerWithin(QUOTE_LIMIT, unavailable("QuoteTimeout")),
      );
    },
  );

  #submit(
    { request, account, expiresAt }: VerifiedTrade,
    settings: GateSettings,
  ) {
    const work = Sponsorship.pipe(
      Effect.flatMap(({ trade }) => trade(request, expiresAt)),
      Effect.provide(this.#sponsorship(settings)),
      Effect.catch(({ _tag }) => Effect.as(unavailable(_tag), maybeSent)),
      this.#trades.withPermitsIfAvailable(1),
      this.#unlessThrottled("trades", maybeSent),
    );

    return this.#unlessSubmitting(`${account} ${request.requestId}`, work).pipe(
      answerWithin(
        TRADE_LIMIT,
        Effect.as(unavailable("TradeTimeout"), maybeSent),
      ),
    );
  }

  #unlessSubmitting(key: string, work: Effect.Effect<SponsorshipAnswer>) {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        if (this.#submitting.has(key)) return false;

        this.#submitting.add(key);
        this.#tally.admitted();

        return true;
      }),
      (isFirst) => (isFirst ? work : Effect.succeed(maybeSent)),
      (isFirst) =>
        Effect.sync(() => {
          if (isFirst) this.#submitting.delete(key);
        }),
    );
  }

  #sponsorship(
    settings: GateSettings,
    database = databaseLayer(settings.databaseUrl),
  ) {
    const { ledger, onboarding } = this.#services;

    return Sponsorship.layer(settings.release).pipe(
      Layer.provide([
        Relayer.layer(settings),
        SponsorQueue.layer,
        onboarding ?? Onboarding.layer(settings.release),
        Submission.layer(settings.submission),
      ]),
      Layer.provide([ledger, database]),
    );
  }

  #unlessThrottled(pool: Pool, otherwise: SponsorshipAnswer) {
    return <E, R>(
      work: Effect.Effect<Option.Option<SponsorshipAnswer>, E, R>,
    ) =>
      Effect.map(
        work,
        Option.getOrElse(() => {
          this.#tally.throttled(pool);

          return otherwise;
        }),
      );
  }

  readonly #settingsOf = Effect.fn("settingsOf")(
    { self: this },
    function* (env: WorkerEnv) {
      this.#settings ??= yield* readSettings(
        env,
        this.#services.acceptsLocalhost,
      ).pipe(
        Effect.tapError(({ message }) => Effect.logError(message)),
        Effect.option,
      );

      return this.#settings;
    },
  );
}

const introduceBrowser = Effect.fn("introduceBrowser")(function* (
  request: Request,
) {
  const known = yield* recognizeBrowser(request);
  const browser = Option.isSome(known) ? known.value : yield* newBrowser;

  return {
    answer: SponsorshipAnswer.cases.Browser.make({
      csrfToken: yield* csrfToken(browser),
    }),
    ...(Option.isNone(known) && { cookie: browserCookie(browser) }),
  } satisfies GateReply;
});

const verifyCaller = Effect.fn("verifyCaller")(function* (
  request: Request,
  browser: Option.Option<Browser>,
) {
  if (!isSameOrigin(request)) {
    return yield* new RequestRejected({ reason: "origin" });
  }

  if (
    Option.isNone(browser) ||
    !(yield* hasCsrfToken(browser.value, request))
  ) {
    return yield* new RequestRejected({ reason: "browser" });
  }

  const media = request.headers.get("Content-Type") ?? "";

  if (media.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return yield* new RequestRejected({ reason: "media" });
  }

  return browser.value;
});

const verifyTrade = Effect.fn("verifyTrade")(function* (request: Request) {
  const { record, intent, authorization } = yield* readBody(request, TradeBody);
  const issued = yield* openQuote(record);

  if (Option.isNone(issued)) {
    return yield* new RequestRejected({ reason: "record" });
  }

  const { requestId, creation, quote } = issued.value;

  const sponsored = yield* requestFor(
    requestId,
    SubmissionRequest.cases.Trade.make({
      creation,
      quote,
      intent,
      authorization,
    }),
  );

  const { identify } = yield* Submission;

  const { account } = yield* identify(sponsored.submission).pipe(
    Effect.catchTag("SubmissionRejected", (rejected) =>
      Effect.fail(
        rejected.reason === "authorization"
          ? new RequestRejected({ reason: "authorization" })
          : rejected,
      ),
    ),
  );

  return {
    request: sponsored,
    account,
    expiresAt: intent.expiresAt,
  } satisfies VerifiedTrade;
});
