import { Clock, Effect, Option } from "effect";

const REJECTIONS_PER_WINDOW = 20;

const WINDOW_MILLIS = 60_000;

const CONCURRENT = 16;

const CONCURRENT_AFTER_REJECTIONS = 1;

const REMEMBERED_SOURCES = 10_000;

interface Source {
  inFlight: number;
  rejected: number;
  countedUntil: number;
}

export class SourceTraffic {
  readonly #sources = new Map<string, Source>();

  within<A, E, R>(key: string, work: Effect.Effect<A, E, R>) {
    return Effect.acquireUseRelease(
      this.#enter(key),
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: () => Effect.asSome(work),
      }),
      (entered) =>
        Effect.sync(() => {
          if (Option.isSome(entered)) entered.value.inFlight -= 1;
        }),
    );
  }

  reject(key: string) {
    return Effect.map(Clock.currentTimeMillis, (now) => {
      this.#current(key, now).rejected += 1;
    });
  }

  #enter(key: string) {
    return Effect.map(Clock.currentTimeMillis, (now) => {
      const source = this.#current(key, now);

      const allowed =
        source.rejected < REJECTIONS_PER_WINDOW
          ? CONCURRENT
          : CONCURRENT_AFTER_REJECTIONS;

      if (source.inFlight >= allowed) return Option.none();

      source.inFlight += 1;

      return Option.some(source);
    });
  }

  #current(key: string, now: number) {
    const known = this.#sources.get(key);

    if (known && known.countedUntil > now) return known;

    if (known) {
      known.rejected = 0;
      known.countedUntil = now + WINDOW_MILLIS;

      return known;
    }

    if (this.#sources.size >= REMEMBERED_SOURCES) this.#forgetIdle();

    const source = {
      inFlight: 0,
      rejected: 0,
      countedUntil: now + WINDOW_MILLIS,
    };

    this.#sources.set(key, source);

    return source;
  }

  #forgetIdle() {
    for (const [key, { inFlight }] of this.#sources) {
      if (inFlight === 0) {
        this.#sources.delete(key);

        return;
      }
    }
  }
}

export function sourceOf(request: Request) {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";

  if (!address.includes(":")) return address;

  const [head = "", tail] = address.split("::");
  const groups = head.split(":");

  const omitted =
    tail === undefined
      ? 0
      : 8 - groups.length - tail.split(":").filter(Boolean).length;

  return [...groups, ...Array.from({ length: omitted }, () => "0")]
    .slice(0, 4)
    .map((group) => Number.parseInt(group || "0", 16).toString(16))
    .join(":");
}
