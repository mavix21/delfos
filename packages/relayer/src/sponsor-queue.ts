import { Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { TicketLapsed } from "./errors.ts";
import { available, bounded, network } from "./journal.ts";

const DEPTHS = { creation: 2, trade: 4 };

export type Lane = keyof typeof DEPTHS;

const LONGEST_WAIT = Duration.toSeconds("20 seconds");

const LEASE = Duration.toSeconds("10 seconds");

const Place = Schema.Struct({ position: Schema.BigInt });

const Turn = Schema.Struct({ ahead: Schema.BigInt });

const Liveness = Schema.Struct({ live: Schema.Boolean });

const Length = Schema.Struct({
  waiting: Schema.Int,
  oldestSeconds: Schema.Int,
});

interface Request {
  readonly account: string;
  readonly requestId: string;
}

export interface Ticket extends Request {
  readonly lane: Lane;
}

export type Place = typeof Place.Type;

export class SponsorQueue extends Context.Service<SponsorQueue>()(
  "@delfos/relayer/SponsorQueue",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient;

      const leased = sql`now() + ${LEASE}::int * interval '1 second'`;

      const isLive = (tickets = "sponsor_queue", at = sql`now()`) => sql`(
        ${sql(tickets)}.held_until > ${at}
          and ${sql(tickets)}.joined_at > ${at} - ${LONGEST_WAIT}::int * interval '1 second'
      )`;

      const isFor = ({ account, requestId }: Request) => sql`(
        network = ${network}
          and account = ${account}
          and request_id = ${requestId}
      )`;

      const atMostOne = <S extends Schema.Top>(
        schema: S,
        statement: Effect.Effect<ReadonlyArray<object>, SqlError>,
      ) =>
        statement.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(schema))),
          Effect.map(([row]) => Option.fromUndefinedOr(row)),
        );

      const waitingIn = (lane: Lane) => sql`
        select count(*) from sponsor_queue
        where network = ${network} and lane = ${lane} and ${isLive()}
      `;

      return {
        join: (ticket: Ticket) =>
          sql
            .withTransaction(
              Effect.gen(function* () {
                yield* sql`select pg_advisory_xact_lock(hashtext('sponsor_queue'))`;
                yield* sql`delete from sponsor_queue where network = ${network} and not ${isLive()}`;

                return yield* atMostOne(
                  Place,
                  sql`
                  insert into sponsor_queue (network, account, request_id, lane, held_until)
                  select ${network}, ${ticket.account}, ${ticket.requestId}::uuid, ${ticket.lane}, ${leased}
                  where (${waitingIn(ticket.lane)}) < ${DEPTHS[ticket.lane]}
                    or exists (
                      select from sponsor_queue where ${isFor(ticket)}
                    )
                  on conflict (network, account, request_id) do update
                    set held_until = excluded.held_until
                  returning position
                `,
                );
              }),
            )
            .pipe(available("the queue entry")),

        turn: ({ position }: Place) =>
          atMostOne(
            Turn,
            sql`
            update sponsor_queue as mine
            set held_until = ${leased}
            where mine.position = ${position} and ${isLive("mine")}
            returning (
              select count(*) from sponsor_queue as other
              where other.network = mine.network
                and other.position < mine.position
                and ${isLive("other")}
            ) as ahead
          `,
          ).pipe(available("the queue turn")),

        hold: ({ position }: Place) =>
          Effect.gen(function* () {
            const reservation = yield* SqlClient;

            yield* reservation`
              select from sponsor_queue where position = ${position} for update
            `;

            const held = yield* reservation`
              select from sponsor_queue
              where position = ${position}
                and ${isLive("sponsor_queue", sql`clock_timestamp()`)}
            `;

            if (held.length === 0) return yield* new TicketLapsed();
          }).pipe(available("the queue ticket")),

        leave: ({ position }: Place) =>
          sql`delete from sponsor_queue where position = ${position}`.pipe(
            available("the queue exit"),
            bounded("the queue exit"),
          ),

        isWaiting: (request: Request) =>
          atMostOne(
            Liveness,
            sql`
              select ${isLive()} as live from sponsor_queue
              where ${isFor(request)}
              for update
            `,
          ).pipe(
            Effect.map(Option.exists(({ live }) => live)),
            available("the queue lookup"),
          ),

        isFull: (lane: Lane) =>
          sql`select where (${waitingIn(lane)}) >= ${DEPTHS[lane]}`.pipe(
            Effect.map((full) => full.length > 0),
            available("the queue depth"),
          ),

        length: sql`
          select
            count(*)::int as waiting,
            coalesce(extract(epoch from now() - min(joined_at)), 0)::int as "oldestSeconds"
          from sponsor_queue
          where network = ${network} and ${isLive()}
        `.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Tuple([Length]))),
          Effect.map(([length]) => length),
          available("the queue length"),
        ),
      };
    }),
  },
) {
  static readonly layer = Layer.effect(SponsorQueue, SponsorQueue.make);
}
