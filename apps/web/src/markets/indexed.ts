import type {
  Chart,
  History,
  Portfolio,
  Receipt,
  Rounds,
} from "@delfos/indexer/responses";
import { Schema } from "effect";
import { useEffect, useState } from "react";

export const indexes = {
  chart: () =>
    import("@delfos/indexer/responses").then((module) => module.Chart),
  history: () =>
    import("@delfos/indexer/responses").then((module) => module.History),
  portfolio: () =>
    import("@delfos/indexer/responses").then((module) => module.Portfolio),
  receipt: () =>
    import("@delfos/indexer/responses").then((module) => module.Receipt),
  rounds: () =>
    import("@delfos/indexer/responses").then((module) => module.Rounds),
};

type Snapshot =
  | typeof Rounds.Type
  | typeof Chart.Type
  | typeof Portfolio.Type
  | typeof History.Type
  | typeof Receipt.Type;

type Read<A> = A | "missing" | "unavailable";

const readAgain = 10000;

export function useIndex<A extends Snapshot, I>(
  schema: () => Promise<Schema.Codec<A, I>>,
  path: string | null,
  through = 0,
) {
  const [latest, setLatest] = useState<{ path: string; data: Read<A> }>();

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();

    let timer: number | undefined;
    let ledger = through;
    let firstRead = true;
    let canMissPoll = false;

    async function read(): Promise<Read<A>> {
      const [codec, response] = await Promise.all([
        schema(),
        fetch("/api/index/" + path, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
          cache: "no-store",
        }),
      ]);

      if (response.status === 404) return "missing";

      if (!response.ok) return "unavailable";

      return Schema.decodeUnknownSync(Schema.toCodecJson(codec))(
        await response.json(),
      );
    }

    const refresh = () => {
      void read()
        .catch((): Read<A> => "unavailable")
        .then((data) => {
          if (controller.signal.aborted) return;

          const catchingUp = firstRead && data === "missing";
          firstRead = false;

          if (catchingUp) {
            timer = window.setTimeout(refresh, readAgain);

            return;
          }

          if (data === "missing" || data === "unavailable") {
            if (!canMissPoll || data === "missing") setLatest({ path, data });
            canMissPoll = false;
          } else if (data.throughLedger >= ledger) {
            canMissPoll = true;
            ledger = data.throughLedger;
            setLatest({ path, data });

            if ("final" in data && data.final) return;
          }

          timer = window.setTimeout(refresh, readAgain);
        });
    };

    refresh();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [schema, path, through]);

  const data = latest?.path === path ? latest.data : undefined;

  if (data === "missing" || data === "unavailable") return { error: data };

  return { data: data && data.throughLedger >= through ? data : undefined };
}
