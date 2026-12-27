import { ContractId } from "@delfos/account/release";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import { Schema } from "effect";
import { useCallback } from "react";

import type { Pick } from "./pick";

export type Match = typeof ContractId.Type;

const isMatch = Schema.is(ContractId);

export function useOpenMatch() {
  const { match } = useParams({ strict: false });

  return isMatch(match) ? match : undefined;
}

export function useTradePlace() {
  const navigate = useNavigate();
  const match = useOpenMatch();
  const action = useLocation({ select: ({ state }) => state.action });

  const remember = useCallback(
    (action: Pick["action"]) =>
      void navigate({
        to: ".",
        search: true,
        state: { action },
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );

  function open(match?: Match, action?: Pick["action"]) {
    const hash = location.hash.slice(1);

    const arrival = {
      hash,
      replace: hash !== "",
      state: action ? { action } : {},
    };

    return match
      ? navigate({ to: "/markets/$match", params: { match }, ...arrival })
      : navigate({ to: "/", ...arrival });
  }

  return { match, action, remember, open };
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    action?: Pick["action"];
  }
}
