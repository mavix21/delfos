import { ContractId } from "@delfos/account/release";
import { BTC_FACTORY } from "@delfos/account/trade";
import { databaseLayer } from "@delfos/relayer/database";
import { Effect, Option, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { EventId, json, Owner } from "./events.ts";
import { Coverage } from "./responses.ts";
import {
  chart,
  football,
  history,
  portfolio,
  positions,
  recent,
  round,
} from "./reads.ts";
import { receipt } from "./receipt.ts";

export const INDEX_PATH = "/api/index/";

const Route = Schema.Union([
  Schema.Struct({ name: Schema.Literal("football"), id: Schema.Undefined }),
  Schema.Struct({ name: Schema.Literal("rounds"), id: Schema.Undefined }),
  Schema.Struct({ name: Schema.Literal("chart"), id: ContractId }),
  Schema.Struct({ name: Schema.Literal("receipt"), id: ContractId }),
  Schema.Struct({ name: Schema.Literal("portfolio"), id: Owner }),
  Schema.Struct({
    name: Schema.Literal("history"),
    id: Owner,
    before: Schema.NullOr(EventId),
  }),
]).pipe(Schema.toTaggedUnion("name"));

const snapshot = Effect.fn("snapshot")(function* <A, E>(
  read: Effect.Effect<A, E, SqlClient>,
) {
  const sql = yield* SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read, read only`;

      const [coverage] = yield* sql`
        select first_ledger as "firstLedger", through_ledger as "throughLedger"
        from btc_index where factory = ${BTC_FACTORY}
      `.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.Tuple([Coverage]))),
      );

      return { coverage, data: yield* read };
    }),
  );
});

const route = Route.match({
  rounds: () => snapshot(recent),
  football: () => snapshot(football),
  chart: ({ id }) => snapshot(chart(id)),
  history: ({ id, before }) => snapshot(history(id, before)),
  portfolio: ({ id }) =>
    snapshot(positions(id)).pipe(
      Effect.flatMap(({ coverage, data }) =>
        portfolio(data).pipe(
          Effect.map((valued) => ({ coverage, data: valued })),
        ),
      ),
    ),
  receipt: ({ id }) =>
    snapshot(round(id)).pipe(
      Effect.flatMap(({ coverage, data }) =>
        receipt(data).pipe(
          Effect.map((details) => ({ coverage, data: details })),
        ),
      ),
    ),
});

const respond = <A>(data: A, status: number) =>
  new Response(json(data), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });

export const indexResponse = Effect.fn("indexResponse")(function* (
  request: Request,
  databaseUrl: string | undefined,
) {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { Allow: "GET" } });

  const { pathname, searchParams } = new URL(request.url);
  const [name, id, ...rest] = pathname.slice(INDEX_PATH.length).split("/");

  const decoded = Schema.decodeUnknownOption(Route)({
    name,
    id,
    before: searchParams.get("before"),
  });

  if (rest.length || Option.isNone(decoded))
    return respond({ error: "invalid-request" }, 400);

  const unavailable = respond({ error: "unavailable" }, 503);

  if (!databaseUrl) return unavailable;

  return yield* route(decoded.value).pipe(
    Effect.map(({ coverage, data }) =>
      data === null
        ? respond({ error: "not-indexed", ...coverage }, 404)
        : respond({ ...coverage, ...data }, 200),
    ),
    Effect.provide(databaseLayer(Redacted.make(databaseUrl))),
    Effect.orElseSucceed(() => unavailable),
  );
});
