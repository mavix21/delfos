import { Effect, Schema } from "effect";

import { RequestRejected } from "../errors.ts";

const MAXIMUM_BYTES = 16 * 1_024;

const utf8 = new TextDecoder("utf-8", { fatal: true });

export const readBody = <S extends Schema.Top>(request: Request, schema: S) =>
  Effect.tryPromise({
    try: (signal) => collect(request, signal),
    catch: () => new RequestRejected({ reason: "body" }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(new RequestRejected({ reason: "body" })),
    }),
    Effect.filterOrFail(
      (bytes) => bytes !== undefined,
      () => new RequestRejected({ reason: "size" }),
    ),
    Effect.flatMap((bytes) =>
      Effect.try({
        try: () => utf8.decode(bytes),
        catch: () => new RequestRejected({ reason: "body" }),
      }),
    ),
    Effect.flatMap((text) =>
      Schema.decodeEffect(Schema.fromJsonString(schema), {
        onExcessProperty: "error",
      })(text).pipe(
        Effect.mapError(() => new RequestRejected({ reason: "schema" })),
      ),
    ),
  );

async function collect(request: Request, signal: AbortSignal) {
  if (Number(request.headers.get("Content-Length")) > MAXIMUM_BYTES) {
    return undefined;
  }

  const reader = request.body?.getReader();
  const collected = new Uint8Array(MAXIMUM_BYTES);
  let size = 0;

  signal.addEventListener("abort", () => void reader?.cancel());

  for (;;) {
    const chunk = await reader?.read();

    if (!chunk || chunk.done) break;

    if (size + chunk.value.length > MAXIMUM_BYTES) {
      void reader?.cancel();

      return undefined;
    }

    collected.set(chunk.value, size);
    size += chunk.value.length;
  }

  return collected.subarray(0, size);
}
