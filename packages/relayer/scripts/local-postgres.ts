import { spawnSync } from "node:child_process";
import { connect } from "node:net";

import { Effect, Schedule } from "effect";

import { LOCAL_DATABASE } from "../src/local-database.ts";
import { SetupFailed } from "./setup-failed.ts";

const IMAGE = "postgres:17";

const { container, volume, host, port, user, password, database } =
  LOCAL_DATABASE;

const readiness = { schedule: Schedule.spaced("500 millis"), times: 60 };

export const ensurePostgres = Effect.gen(function* () {
  const state = yield* containerState;

  if (state !== "running") {
    if (yield* isPortTaken) {
      return yield* new SetupFailed({
        problem: `port ${port} is taken by another process. Free it and run setup again.`,
      });
    }

    yield* state === "missing" ? create : docker("start", container);
  }

  yield* acceptsConnections.pipe(
    Effect.retry(readiness),
    Effect.mapError(
      () =>
        new SetupFailed({
          problem: `${container} did not accept connections in time. Check \`docker logs ${container}\`.`,
        }),
    ),
  );

  return state;
});

const containerState = Effect.gen(function* () {
  const { status, stdout, stderr, error } = spawnSync(
    "docker",
    ["inspect", "--format", "{{.State.Running}}", container],
    { encoding: "utf8" },
  );

  if (error) {
    return yield* new SetupFailed({
      problem: "Docker is not installed. Install Docker Desktop and retry.",
    });
  }

  if (status === 0) {
    return stdout.trim() === "true" ? "running" : "stopped";
  }

  if (/no such object/i.test(stderr)) return "missing";

  return yield* new SetupFailed({
    problem: `Docker is not answering. Start Docker Desktop and retry.\n${stderr.trim()}`,
  });
});

const create = docker(
  "run",
  "--detach",
  "--name",
  container,
  "--env",
  `POSTGRES_USER=${user}`,
  "--env",
  `POSTGRES_PASSWORD=${password}`,
  "--env",
  `POSTGRES_DB=${database}`,
  "--publish",
  `${host}:${port}:5432`,
  "--volume",
  `${volume}:/var/lib/postgresql/data`,
  IMAGE,
);

const acceptsConnections = docker(
  "exec",
  container,
  "pg_isready",
  "--quiet",
  "--host",
  "127.0.0.1",
  "--username",
  user,
  "--dbname",
  database,
);

const isPortTaken = Effect.callback<boolean>((resume) => {
  const socket = connect({ host, port });

  const answer = (taken: boolean) => {
    socket.destroy();
    resume(Effect.succeed(taken));
  };

  socket.once("connect", () => answer(true));
  socket.once("error", () => answer(false));
});

function docker(...command: ReadonlyArray<string>) {
  return Effect.suspend(() => {
    const { status, stderr } = spawnSync("docker", command, {
      encoding: "utf8",
    });

    return status === 0
      ? Effect.void
      : Effect.fail(
          new SetupFailed({
            problem: `\`docker ${command[0]}\` failed for ${container}.\n${stderr.trim()}`,
          }),
        );
  });
}
