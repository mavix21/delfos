import { CENT, dollarAmount, parseDollars } from "@delfos/account/dollars";
import type { TradeOrder } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { Fingerprint } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { m } from "../paraglide/messages.js";
import { useAccount } from "./account";
import { outcomeLabels, tradeLabel } from "./amounts";
import { type Failure, failures, type Problem } from "./failures";
import type { Offer } from "./offer";
import type { Setup } from "./passkey";
import { type Pick, takePick } from "./pick";
import { PickForm } from "./pick-form";
import type { Settled } from "./settlement";
import { Terms } from "./terms";
import { Receipt, type ReceiptTrade } from "./receipt";
import { lastRoundLabel, RoundResult } from "./round-result";
import { RoundWait } from "./round-wait";
import { useLastRound } from "./use-result";
import { type NextRound, seconds } from "./use-round";

const Onboarding = lazy(() => import("./onboarding"));

const requoted = new Map<Failure, Failure>([
  ["quote", "late"],
  ["late", "late"],
  ["moved", "moved"],
]);

type PanelProps = {
  isRoundLoaded: boolean;
  market: TradeOrder["market"] | null;
  end: bigint;
  now: bigint;
  closed: boolean;
  onClosed: () => void;
  next: NextRound | undefined;
  hasLeft: boolean;
  onLeave: () => void;
};

type Priced = { account: TradeOrder["market"] | null; offer: Offer };

function enteredDollars(value: string) {
  const amount = parseDollars(value.replace(/([.,]\d{2})0+$/, "$1"));

  return amount !== null && amount % CENT === 0n ? amount : null;
}

export function TradePanel({
  isRoundLoaded,
  market,
  end,
  now,
  closed,
  onClosed,
  next,
  hasLeft,
  onLeave,
}: PanelProps) {
  const [pick, setPick] = useState<Pick>({
    market: null,
    action: "buy",
    outcome: "Yes",
    input: "2",
  });

  const [priced, setPriced] = useState<Priced>();
  const [problem, setProblem] = useState<Failure>();
  const [work, setWork] = useState<"pricing" | "signing">();
  const [trade, setTrade] = useState<ReceiptTrade>();
  const [settled, setSettled] = useState<Settled>();
  const [isReceiptOpen, setReceiptOpen] = useState(false);
  const [setup, setSetup] = useState<Setup>();
  const summary = useRef<HTMLDivElement>(null);
  const { account, view, unread, refresh } = useAccount(market, settled);

  const lastRound = useLastRound(
    isRoundLoaded ? account : null,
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
    closed && !hasLeft && !work && (!isReceiptOpen || trade?.settled)
      ? ownRound
      : undefined;

  const showsReceipt = isReceiptOpen && !ended;
  const waitsFor = ended || showsReceipt || work ? undefined : next;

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
    priced?.offer.intent.amount === amount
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

  useEffect(() => {
    const returning = takePick();

    if (returning) setPick(returning);
  }, []);

  useEffect(() => {
    if (isCredited) refresh();
  }, [isCredited, refresh]);

  useEffect(() => {
    if (offer || problem) summary.current?.scrollIntoView({ block: "nearest" });
  }, [offer, problem]);

  const leave = useCallback(() => {
    setPick((left) =>
      left.action === "buy" ? left : { ...left, action: "buy", input: "2" },
    );
    setPriced(undefined);
    setProblem(undefined);
    setReceiptOpen(false);
    onLeave();
  }, [onLeave]);

  useEffect(() => {
    if (isDone) leave();
  }, [isDone, leave]);

  function change(chosen: Pick) {
    setPick({ ...chosen, market: null });
    setPriced(undefined);
    setProblem(undefined);
  }

  async function price(order: TradeOrder, note?: Failure) {
    if (account === undefined) return;
    setPriced(undefined);
    setProblem(undefined);

    if (seconds() >= end) return onClosed();
    setWork("pricing");

    try {
      const [{ requestOffer }] = await Promise.all([
        import("./offer"),
        import("./settlement"),
      ]);

      const result = await requestOffer(order, end, account);

      if (!("error" in result)) {
        setPriced({ account, offer: result });
        setProblem(note);
      } else if (result.error === "closed") onClosed();
      else setProblem(result.error);
    } catch {
      setProblem("LedgerUnavailable");
    } finally {
      setWork(undefined);
    }
  }

  async function review() {
    if (!market || amount === null || isReading) return;

    if (balances && amount > (buy ? balances.cash : held)) {
      setPriced(undefined);
      setProblem(buy ? "cash" : "holding");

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
      setProblem(failure);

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
    setProblem(undefined);
    setWork("signing");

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
    setSetup(await beginSetup({ ...pick, market }).catch(setupFailure));
    setPriced(undefined);
  }

  function finish() {
    setReceiptOpen(false);
    setPriced(undefined);
    setPick({ ...pick, input: buy ? pick.input : null });
  }

  const note = work
    ? work === "pricing"
      ? m.checking_price()
      : m.waiting_device()
    : invalid
      ? m.invalid_amount()
      : problem
        ? failures[problem]()
        : isExpired
          ? m.price_expired()
          : market && pick.market && pick.market !== market
            ? m.new_round()
            : !buy && !isReading && held === 0n
              ? m.nothing_held()
              : null;

  const hint = note || offer || lastRound || !market ? null : m.price_hint();

  const action = showsReceipt ? (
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
      {market && isReading
        ? m.reading_cash()
        : isExpired
          ? m.review_again()
          : buy
            ? m.buy_outcome({ outcome: outcomeLabels[pick.outcome]() })
            : m.get_price()}
    </Button>
  );

  return (
    <div className="contents nav:col-span-5 nav:grid nav:grid-cols-1 nav:gap-6 nav:rounded-lg nav:bg-surface nav:p-6 wide:p-8">
      <div className="grid grid-cols-1 max-nav:rounded-lg max-nav:bg-surface max-nav:px-4 max-nav:py-4 compact:max-nav:px-5">
        <div
          inert={showsReceipt || ended !== undefined}
          className="col-start-1 row-start-1 grid grid-cols-1 gap-4 inert:invisible"
        >
          <div className="grid grid-cols-1">
            <div
              inert={waitsFor !== undefined}
              className="col-start-1 row-start-1 grid grid-cols-1 gap-4 inert:invisible"
            >
              <PickForm
                pick={pick}
                shown={shown}
                belowCent={belowCent}
                invalid={invalid}
                disabled={work !== undefined}
                hasHolding={held > 0n}
                onChange={change}
              />
              <div
                ref={summary}
                data-testid="summary"
                className="flex min-h-42 flex-col gap-4 border-t border-hairline pt-4 text-caption tabular-nums max-nav:scroll-mb-32"
              >
                {offer && (
                  <Terms offer={offer} held={held} isExpired={isExpired} />
                )}
                <div
                  className={`flex min-h-9 grow gap-3 ${offer ? "justify-between" : "items-center justify-center text-center"}`}
                >
                  <div className={note ? "" : "text-secondary"}>
                    {!waitsFor && (
                      <p role="status" data-testid="note">
                        {note ??
                          (!offer && lastRound && lastRoundLabel(lastRound))}
                      </p>
                    )}
                    {hint && <p>{hint}</p>}
                  </div>
                  {offer && !isExpired && !work && (
                    <span role="timer" className="shrink-0 text-secondary">
                      {m.price_good({ time: String(secondsLeft) })}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {waitsFor && (
              <RoundWait next={waitsFor} now={now} lastRound={lastRound} />
            )}
          </div>
          <section className="grid min-h-39 content-center gap-1 border-t border-hairline pt-2 text-caption text-secondary wide:min-h-28">
            <Suspense fallback={null}>
              <Onboarding
                pick={{ ...pick, market }}
                setup={setup}
                setSetup={setSetup}
                isRemembered={Boolean(account)}
                view={view}
                unread={unread ? failures[unread]() : undefined}
                onChange={refresh}
              />
            </Suspense>
          </section>
        </div>
        {showsReceipt && trade && (
          <Receipt trade={trade} remaining={remaining} />
        )}
        {ended && <RoundResult round={ended} />}
      </div>
      <div
        inert={waitsFor !== undefined}
        className="flex gap-3 inert:invisible max-nav:sticky max-nav:bottom-0 max-nav:z-10 max-nav:-mx-4 max-nav:mt-auto max-nav:border-t max-nav:border-hairline max-nav:bg-canvas max-nav:px-4 max-nav:pt-3 max-nav:pb-sheet"
      >
        {action}
      </div>
    </div>
  );
}
