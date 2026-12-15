import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Context, Effect } from "effect";

import { ReleaseFileError } from "./release-errors.ts";
import { Digest } from "./release-schema.ts";

export class ReleaseDirectory extends Context.Service<
  ReleaseDirectory,
  string
>()("@delfos/contracts/ReleaseDirectory") {}

export const sha256 = (bytes: Uint8Array) =>
  Digest.make(createHash("sha256").update(bytes).digest("hex"));

const access = <A>(path: string, operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: () => new ReleaseFileError({ path }),
  });

export const readBytes = Effect.fn("readBytes")(function* (path: string) {
  const full = resolve(yield* ReleaseDirectory, path);

  return yield* access(full, () => readFile(full));
});

export const readOptional = Effect.fn("readOptional")(function* (path: string) {
  const full = resolve(yield* ReleaseDirectory, path);

  return yield* access(full, () =>
    readFile(full).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;

      throw error;
    }),
  );
});

export const publish = Effect.fn("publish")(function* (
  name: string,
  contents: Uint8Array | string,
) {
  const directory = join(yield* ReleaseDirectory, "deployments");
  const target = join(directory, name);
  const staged = join(directory, `.${name}.${randomUUID()}.tmp`);

  yield* access(directory, () => mkdir(directory, { recursive: true }));
  yield* access(target, async () => {
    await writeFile(staged, contents, { flag: "wx" });
    await rename(staged, target);
  }).pipe(Effect.ensuring(Effect.promise(() => rm(staged, { force: true }))));
});

export const temporaryDirectory = Effect.acquireRelease(
  access(tmpdir(), () => mkdtemp(join(tmpdir(), "delfos-release-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
);
