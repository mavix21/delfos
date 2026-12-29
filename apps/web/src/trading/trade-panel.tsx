import { CENT, dollarAmount, parseDollars } from "@delfos/account/dollars";
import type { TradeOrder } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { VisuallyHidden } from "@delfos/ui/components/layout";
import { SkeletonBlock } from "@delfos/ui/components/loading";
import { Layer, Stage } from "@delfos/ui/components/stage";
import { Link } from "@tanstack/react-router";
import { Fingerprint } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import type { MatchReceipt } from "@delfos/indexer/responses";
import { MatchResult } from "../markets/match";
import { m } from "../paraglide/messages.js";
import { useAccount } from "./account";
import { AccountSkeleton } from "./account-skeleton";
import { outcomeLabels, tradeLabel } from "./amounts";
import { type Failure, failures, type Problem } from "./failures";
import { FormSkeleton } from "./form-skeleton";
import { LastRound } from "./last-round";
import type { Offer } from "./offer";
import { type Pick, takePick } from "./pick";
import { PickForm } from "./pick-form";
import { scrolling } from "./scrolling";
import type { Settled } from "./settlement";
import { Terms } from "./terms";
import { Receipt, type ReceiptTrade } from "./receipt";
import { RoundResult } from "./round-result";
import { RoundWait } from "./round-wait";
import { type Match, useTradePlace } from "./trade-place";
import { useLastRound } from "./use-result";
import { type useRound, seconds } from "./use-round";
import { useSetup } from "./use-setup";

const Onboarding = lazy(() => import("./onboarding"));

const requoted = new Map<Failure, Failure>([
  ["quote", "late"],
  ["late", "late"],
  ["moved", "moved"],
]);

type Priced = { account: TradeOrder["market"] | null; offer: Offer };

function enteredDollars(value: string) {
  const amount = parseDollars(value.replace(/([.,]\d{2})0+$/, "$1"));

  return amount !== null && amount % CENT === 0n ? amount : null;
}

export function useTrading(
  live: ReturnType<typeof useRound>,
  receipt?: typeof MatchReceipt.Type,
) {
  const { match, action: opened, isOpen, remember, open } = useTradePlace();
  const [busyMatch, setBusyMatch] = useState<Match>();
  const [closedMatch, setClosedMatch] = useState<string>();
  const { now, leave: onLeave } = live;
  const market = match ? (receipt?.market ?? null) : live.market;
  const end = match ? (receipt?.cutoff ?? 0n) : (live.round?.end ?? 0n);
  const isRoundLoaded = match ? Boolean(receipt) : live.round !== null;

  const closed = match
    ? Boolean(receipt && (now >= end || receipt.final || closedMatch === match))
    : live.isClosed;

  const onClosed = match ? () => setClosedMatch(match) : live.close;
  const next = match ? undefined : live.next;
  const hasLeft = live.hasLeft;

  const visited = useRef<{
    match: Match | undefined;
    opened: Pick["action"] | undefined;
  }>(undefined);

  const [pick, setPick] = useState<Pick>({
    market: null,
    action: "buy",
    outcome: "Yes",
    input: "2",
  });

  const [priced, setPriced] = useState<Priced>();
  const [failed, setFailed] = useState<{ market: Match; failure: Failure }>();
  const [work, setWork] = useState<"pricing" | "signing">();
  const [trade, setTrade] = useState<ReceiptTrade>();
  const [settled, setSettled] = useState<Settled>();
  const [isReceiptOpen, setReceiptOpen] = useState(false);
  const { account, view, unread, refresh } = useAccount(market, settled);
  const problem = failed?.market === market ? failed?.failure : undefined;
  const isPending = Boolean(trade && !trade.settled);

  const [setup, setSetup] = useSetup(refresh);
  const summary = useRef<HTMLDivElement>(null);

  const lastRound = useLastRound(
    !match && isRoundLoaded ? account : null,
    closed ? null : market,
    settled,
  );

  const isCredited = Boolean(lastRound?.isPaid);

  const buy = pick.action === "buy";
  const balances = view?.market === market ? view.balances : undefined;
  const isReading = account === undefined || (account !== null && !balances);
  const held = balances?.[pick.outcome] ?? 0n;

  const isHolding =
    balances !== undefined && (balances.Yes > 0n || balances.No > 0n);

  const ownRound =
    market && lastRound?.market === market
      ? lastRound
      : market && isHolding
        ? { market, result: null, payout: 0n, isPaid: false }
        : undefined;

  const ended =
    !match && closed && !hasLeft && !work && (!isReceiptOpen || trade?.settled)
      ? ownRound
      : undefined;

  const showsReceipt =
    isReceiptOpen && !ended && trade?.intent.market === market;

  const matchResult = closed && !showsReceipt && receipt;
  const waitsFor = ended || showsReceipt || work ? undefined : next;
  const isSeeking = !isRoundLoaded && !waitsFor;
  const canTrade = !isSeeking && !waitsFor;
  const showsForm = canTrade && !ended && !showsReceipt && !matchResult;

  const isDone =
    closed &&
    !hasLeft &&
    waitsFor !== undefined &&
    (account === null ||
      (balances !== undefined && !isHolding && !view?.unsettled));

  const full = !buy && pick.input === null && held > 0n ? held : null;
  const belowCent = full !== null && full < CENT;

  const shown = full
    ? dollarAmount(belowCent ? CENT : full, "down")
    : (pick.input ?? "");

  const amount = full ?? enteredDollars(shown);
  const invalid = shown !== "" && amount === null;

  const offer =
    priced?.account === account &&
    priced?.offer.intent.market === market &&
    priced?.offer.intent.action === pick.action &&
    priced.offer.intent.outcome === pick.outcome &&
    priced.offer.intent.amount === amount
      ? priced?.offer
      : undefined;

  const remaining =
    trade?.settled &&
    view?.account === trade.account &&
    view.market === trade.intent.market
      ? view.balances[trade.intent.outcome]
      : undefined;

  const secondsLeft = offer ? offer.intent.expiresAt - now : 0n;
  const isExpired = offer !== undefined && secondsLeft <= 0n;
  const isPricing = work === "pricing";

  const otherPending =
    trade && !trade.settled && trade.intent.market !== market;

  const order =
    amount !== null && (offer || isPricing)
      ? { action: pick.action, outcome: pick.outcome, amount }
      : undefined;

  useEffect(() => {
    const returning = takePick();

    if (returning) {
      setPick(returning);

      if (returning.match) void open(returning.match, returning.action, true);
    }
  }, []);

  useEffect(() => {
    if (match && live.isClosed && !hasLeft) onLeave();
  }, [match, live.isClosed, hasLeft, onLeave]);

  useEffect(() => {
    if (!receipt?.final || !account) return;
    refresh();

    if (!isHolding) return;
    const timer = window.setInterval(refresh, 10000);

    return () => window.clearInterval(timer);
  }, [receipt?.final?.transaction, account, isHolding, refresh]);

  useEffect(() => {
    if (isCredited) refresh();
  }, [isCredited, refresh]);

  useEffect(() => {
    if (isPricing || problem)
      summary.current?.scrollIntoView({
        block: "nearest",
        behavior: scrolling(),
      });
  }, [isPricing, problem]);

  const leave = useCallback(() => {
    setPick((left) =>
      left.action === "buy" ? left : { ...left, action: "buy", input: "2" },
    );
    setPriced(undefined);
    setFailed(undefined);

    if (!isPending) setReceiptOpen(false);

    if (opened === "sell") remember("buy");
    else visited.current = undefined;

    onLeave();
  }, [isPending, onLeave, opened, remember]);

  useEffect(() => {
    if (isDone) leave();
  }, [isDone, leave]);

  useEffect(() => {
    if (work || !isOpen) return;
    const last = visited.current;
    const isSameMarket = !last || last.match === match;

    if (last && isSameMarket && last.opened === opened) return;
    visited.current = { match, opened };
    const action = opened ?? (isSameMarket ? pick.action : "buy");

    if (!opened && action === "sell") remember(action);

    if (action === pick.action) return;

    setPick((current) => ({
      ...current,
      action,
      input: action === "sell" ? null : "2",
    }));
    setPriced(undefined);
    setFailed(undefined);
  }, [isOpen, match, opened, pick.action, remember, work]);

  function change(chosen: Pick) {
    setPick({ ...chosen, market: null });
    setPriced(undefined);
    setFailed(undefined);
  }

  function choose(action: Pick["action"], outcome: Pick["outcome"]) {
    if (work || isPending) return false;
    setReceiptOpen(false);
    change({ action, outcome, market, input: action === "buy" ? "2" : null });

    return true;
  }

  async function price(order: TradeOrder, note?: Failure) {
    if (account === undefined) return;
    setPriced(undefined);
    setFailed(undefined);

    if (seconds() >= end) return onClosed();
    setWork("pricing");
    setBusyMatch(match);

    try {
      const [{ requestOffer }] = await Promise.all([
        import("./offer"),
        import("./settlement"),
      ]);

      const result = await requestOffer(order, end, account);

      if (!("error" in result)) {
        setPriced({ account, offer: result });
        setFailed(note && { market: order.market, failure: note });
      } else if (result.error === "closed") onClosed();
      else setFailed({ market: order.market, failure: result.error });
    } catch {
      setFailed({ market: order.market, failure: "LedgerUnavailable" });
    } finally {
      setWork(undefined);
    }
  }

  async function review() {
    if (!market || amount === null || isReading || otherPending) return;

    if (balances && amount > (buy ? balances.cash : held)) {
      setPriced(undefined);
      setFailed({ market, failure: buy ? "cash" : "holding" });

      return;
    }

    const { action, outcome } = pick;
    setPick({ ...pick, market: null });
    await price({ market, action, outcome, amount });
  }

  async function stop({ intent }: Offer, failure: Failure) {
    setPriced(undefined);
    setReceiptOpen(false);
    setTrade(undefined);
    const note = requoted.get(failure);

    if (!note) {
      setFailed({ market: intent.market, failure });

      return;
    }

    const { action, outcome } = intent;
    await price(
      { market: intent.market, action, outcome, amount: intent.amount },
      note,
    );
  }

  async function confirm(confirmed: Offer) {
    if (!confirmed.confirm || !account) return;
    const { intent } = confirmed;
    setFailed(undefined);
    setWork("signing");
    setBusyMatch(match);

    const signed = await confirmed
      .confirm()
      .catch((): Problem => ({ error: "signing" }));

    setWork(undefined);

    if ("error" in signed) return stop(confirmed, signed.error);

    setTrade({ account, intent, isMatched: false });
    setReceiptOpen(true);
    const { settleTrade } = await import("./settlement");

    const outcome = await settleTrade(signed, () =>
      setTrade((sent) => sent && { ...sent, isMatched: true }),
    );

    if ("error" in outcome) return stop(confirmed, outcome.error);

    setTrade((sent) => sent && { ...sent, settled: outcome });
    setSettled(outcome);
  }

  async function createAccount() {
    const { beginSetup, setupFailure } = await import("./passkey");
    setSetup(await beginSetup({ ...pick, market, match }).catch(setupFailure));
    setPriced(undefined);
  }

  function finish() {
    setReceiptOpen(false);
    setPriced(undefined);
    setPick({ ...pick, input: buy ? pick.input : null });
  }

  const note = isPricing ? (
    <VisuallyHidden>{m.checking_price()}</VisuallyHidden>
  ) : work ? (
    <VisuallyHidden>{m.waiting_device()}</VisuallyHidden>
  ) : invalid ? (
    m.invalid_amount()
  ) : problem ? (
    failures[problem]()
  ) : isExpired ? (
    m.price_expired()
  ) : market && pick.market && pick.market !== market ? (
    m.new_round()
  ) : !buy && !isReading && held === 0n ? (
    m.nothing_held()
  ) : null;

  const idle = lastRound ? <LastRound round={lastRound} /> : null;

  const action = matchResult ? (
    <Button className="min-h-14 grow" render={<Link to="/portfolio" />}>
      {m.portfolio()}
    </Button>
  ) : !canTrade ? (
    <SkeletonBlock isStill={!isSeeking} className="h-14 grow rounded-full" />
  ) : showsReceipt ? (
    <Button
      key="done"
      className="min-h-14 grow disabled:opacity-50"
      disabled={!trade?.settled}
      onClick={finish}
    >
      {m.done()}
    </Button>
  ) : ended ? (
    <Button key="next" className="min-h-14 grow" onClick={leave}>
      {m.next_round()}
    </Button>
  ) : otherPending ? (
    <SkeletonBlock className="h-14 grow rounded-full" />
  ) : offer && !isExpired ? (
    <Button
      key="confirm"
      tone="orange"
      className="min-h-14 grow wrap-anywhere"
      pendingAnnouncement={m.waiting_device()}
      onClick={() => (offer.confirm ? confirm(offer) : createAccount())}
    >
      {offer.confirm && <Fingerprint className="max-compact:hidden" />}
      {tradeLabel(offer.intent)}
    </Button>
  ) : (
    <Button
      key="price"
      className="min-h-14 grow disabled:opacity-50"
      disabled={!market || amount === null || isReading || work !== undefined}
      pendingAnnouncement={m.checking_price()}
      onClick={review}
    >
      {isExpired
        ? m.review_again()
        : buy
          ? m.buy_outcome({ outcome: outcomeLabels[pick.outcome]() })
          : m.get_price()}
    </Button>
  );

  const panel = (
    <div className="contents nav:col-span-5 nav:row-span-2 nav:grid nav:grid-cols-1 nav:gap-6 nav:rounded-lg nav:bg-surface nav:p-6 wide:p-8">
      <div className="grid grid-cols-1 gap-4 max-nav:rounded-lg max-nav:bg-surface max-nav:p-4 compact:max-nav:px-5">
        <Stage>
          <Layer isShown={showsForm}>
            <div inert={work !== undefined}>
              <PickForm
                pick={pick}
                shown={shown}
                belowCent={belowCent}
                invalid={invalid}
                hasHolding={held > 0n}
                onChange={(chosen) => {
                  if (chosen.action !== pick.action) remember(chosen.action);
                  change(chosen);
                }}
              />
            </div>
            <div
              ref={summary}
              data-testid="summary"
              className="mt-4 flex min-h-42 flex-col gap-4 border-t border-hairline pt-4 text-caption tabular-nums max-nav:scroll-mb-44"
            >
              {order && (
                <Terms
                  order={order}
                  offer={offer}
                  held={held}
                  isExpired={isExpired}
                />
              )}
              <div
                key={order ? "terms" : "idle"}
                className={`flex min-h-9 grow gap-3 ${order ? "justify-between" : "items-center justify-center text-center"}`}
              >
                {showsForm && (
                  <p
                    role="status"
                    data-testid="note"
                    className={note ? "grow" : "grow text-secondary"}
                  >
                    {note ?? (order ? null : idle)}
                  </p>
                )}
                {offer && !isExpired && !work && (
                  <span role="timer" className="shrink-0 text-secondary">
                    {m.price_good({ time: String(secondsLeft) })}
                  </span>
                )}
              </div>
            </div>
          </Layer>
          <Layer isShown={isSeeking}>
            <FormSkeleton />
          </Layer>
          <Layer isShown={!isSeeking && !showsForm}>
            {showsReceipt && trade && (
              <Receipt key="receipt" trade={trade} remaining={remaining} />
            )}
            {matchResult && <MatchResult receipt={matchResult} />}
            {ended && <RoundResult key="result" round={ended} />}
            {waitsFor && (
              <RoundWait
                key="wait"
                next={waitsFor}
                now={now}
                lastRound={lastRound}
              />
            )}
          </Layer>
        </Stage>
        <section
          id="account"
          tabIndex={-1}
          className="grid scroll-mb-44 min-h-39 content-start gap-1 border-t border-hairline pt-2 text-caption text-secondary wide:min-h-28"
        >
          <Suspense fallback={<AccountSkeleton account={account} />}>
            <Onboarding
              pick={{ ...pick, market, match }}
              setup={setup}
              setSetup={setSetup}
              account={account}
              showHoldings={showsForm && balances !== undefined}
              view={view}
              unread={unread ? failures[unread]() : undefined}
              onChange={refresh}
            />
          </Suspense>
        </section>
      </div>
      <div className="flex gap-3 max-nav:sticky max-nav:bottom-navigation max-nav:z-10 max-nav:-mx-4 max-nav:mt-auto max-nav:border-t max-nav:border-hairline max-nav:bg-canvas max-nav:px-4 max-nav:pt-3 max-nav:pb-3">
        {action}
      </div>
    </div>
  );

  return {
    panel,
    choose,
    trade: (action: Pick["action"], outcome: Pick["outcome"], match?: Match) =>
      choose(action, outcome) ? open(match, action) : open(busyMatch),
    openPending: () => open(isPending ? busyMatch : undefined),
    account,
    view,
    unread,
    refresh,
    outcome: ended?.result,
    through: settled?.ledger ?? 0,
    isPending,
  };
}
