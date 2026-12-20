import { Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import { databaseLayer, migrate } from "../database.ts";
import { LOCAL_DATABASE_URL } from "../local-database.ts";

export const createDatabase = Effect.fn("createDatabase")(function* () {
  const name = `delfos_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const url = new URL(LOCAL_DATABASE_URL);

  url.pathname = `/${name}`;

  yield* administer((sql) => sql`create database ${sql(name)}`);

  yield* migrate.pipe(Effect.provide(connection(url.href)));

  return {
    url: url.href,
    connection: () => connection(url.href),
    drop: administer(
      (sql) => sql`drop database if exists ${sql(name)} with (force)`,
    ),
  };
});

export type TestDatabase = Effect.Success<ReturnType<typeof createDatabase>>;

const connection = (url: string) =>
  databaseLayer(Redacted.make(url)).pipe(Layer.orDie);

const administer = (
  command: (sql: SqlClient) => Effect.Effect<ReadonlyArray<object>, object>,
) =>
  SqlClient.pipe(
    Effect.flatMap(command),
    Effect.provide(connection(LOCAL_DATABASE_URL)),
    Effect.asVoid,
    Effect.orDie,
  );
