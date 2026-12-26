import type { TradeOrder } from "@delfos/account/trade";
import { useCallback, useEffect, useState } from "react";

import type { Failure } from "./failures";
import type { AccountView } from "./offer";
import type { Settled } from "./settlement";

type Account = TradeOrder["market"];

const READ_AGAIN = 5000;

export function useAccount(
  market: Account | null,
  settled: Settled | undefined,
) {
  const [account, setAccount] = useState<Account | null>();
  const [view, setView] = useState<AccountView>();
  const [unread, setUnread] = useState<Failure | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let current = true;
    let timer: number | undefined;

    const readAgain = () => {
      timer = window.setTimeout(attempt, READ_AGAIN);
    };

    async function read() {
      const { rememberedAccount } = await import("./remembered");
      const remembered = await rememberedAccount().catch(() => null);

      if (!current) return;
      setAccount(remembered);

      if (!remembered) {
        setView(undefined);
        setUnread(null);
      }

      const { connectAhead, readAccount } = await import("./offer");

      if (!current || !remembered) return;
      void connectAhead(remembered);
      const result = await readAccount(market, remembered, settled);

      if (!current) return;
      const failed = "error" in result;
      setUnread(failed ? result.error : null);

      if (!failed) setView(result);

      if (failed || result.unsettled) readAgain();
    }

    const attempt = () =>
      void read().catch(() => {
        if (!current) return;
        setUnread("LedgerUnavailable");
        readAgain();
      });

    attempt();

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [market, settled, reads]);

  const refresh = useCallback(() => setReads((count) => count + 1), []);

  return {
    account,
    view:
      view && view.account === account && view.ledger === settled?.ledger
        ? view
        : undefined,
    unread,
    refresh,
  };
}
