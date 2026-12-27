import { useEffect, useState } from "react";

import type { Setup } from "./passkey";

const checkAgainAfter = new Map<Setup, number>([
  ["pending", 5000],
  ["funding", 5000],
  ["unfunded", 15000],
]);

const crediting = new Set<Setup>(["funding", "funded", "unfunded"]);

export const isCredit = (setup: Setup) => crediting.has(setup);

const readSetup = (arrival?: string) =>
  import("./passkey").then(({ openSetup, setupFailure }) =>
    openSetup(arrival).catch(setupFailure),
  );

export function useSetup(onChange: () => void) {
  const [setup, setSetup] = useState<Setup>();

  useEffect(() => {
    let current = true;

    void readSetup(location.hash).then((result) => {
      if (!current) return;
      setSetup((chosen) => chosen ?? result);

      if (isCredit(result)) onChange();
    });

    return () => {
      current = false;
    };
  }, [onChange]);

  useEffect(() => {
    const wait = setup && checkAgainAfter.get(setup);

    if (!wait) return;
    let current = true;

    async function check() {
      const result = await readSetup();

      if (!current) return;

      if (result === setup) timer = window.setTimeout(check, wait);
      else {
        setSetup(result);
        onChange();
      }
    }

    let timer = window.setTimeout(check, wait);

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [setup, onChange]);

  return [setup, setSetup] as const;
}
