import { PgClient } from "@effect/sql-pg";
import * as PgMigrator from "@effect/sql-pg/PgMigrator";
import { Duration, type Redacted } from "effect";
import * as Migrator from "effect/sql/Migrator";

import { migrations } from "./migrations.ts";

export const databaseLayer = (url: Redacted.Redacted) =>
  PgClient.layer({
    url,
    connectTimeout: Duration.seconds(10),
    applicationName: "delfos-relayer",
  });

export const migrate = Migrator.make({})({
  loader: PgMigrator.fromRecord(migrations),
});
