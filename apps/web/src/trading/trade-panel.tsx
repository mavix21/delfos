import { CENT, dollarAmount, parseDollars } from "@delfos/account/dollars";
import type { TradeOrder } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { CurrencyField } from "@delfos/ui/components/fields";
import { InlineTabs } from "@delfos/ui/components/tabs";
import { Segments } from "@delfos/ui/components/segments";
import { ArrowDownRight, ArrowUpRight, Fingerprint } from "lucide-react";
import { Schema, Option } from "effect";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { m } from "../paraglide/messages.js";
import type { Failure, Offer, Session } from "./offer";

const Onboarding = lazy(() => import("./onboarding"));

const SavedPick = Schema.fromJsonString(
  Schema.Struct({
    outcome: Schema.Literals(["Yes", "No"]),
    input: Schema.String,
  }),
);

const messages = {
  LedgerUnavailable: m.network_error,
  ReleaseRejected: m.release_error,
  AccountRejected: m.owner_error,
  CreationRejected: m.owner_error,
  CreationNotFound: m.account_error,
  SchemaError: m.account_error,
  market: m.market_error,
  quote: m.price_error,
  connection: m.account_error,
  authorization: m.authorization_error,
  refused: m.price_refused,
  superseded: m.changed_error,
  cancelled: m.cancelled_error,
  signing: m.sign_error,
  cash: m.no_cash,
  holding: m.no_holding,
  closed: m.closed_round,
} satisfies Record<Failure, () => string>;

type PanelProps = {
  market: TradeOrder["market"] | null;
  end: bigint;
  now: bigint;
  closed: boolean;
  onClosed: () => void;
  roundAction: ReactNode;
};

const outcomeLabels = { Yes: m.yes, No: m.no };

function dollars(amount: bigint, rounding: "up" | "down" = "down") {
  if (amount > 0n && amount < CENT) return "<$0.01";

  return "$" + dollarAmount(amount, rounding);
}

function enteredDollars(value: string) {
  const amount = parseDollars(value.replace(/([.,]\d{2})0+$/, "$1"));

  return amount !== null && amount % CENT === 0n ? amount : null;
}

async function loadAccount(
  market: TradeOrder["market"],
): Promise<Session | null | { error: Failure }> {
  const response = await fetch("/api/trader", {
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });

  if (response.status === 204) return null;

  if (!response.ok) return { error: "connection" };

  const { verifySession } = await import("./offer");

  return verifySession(market, await response.text());
}

function TradeCard({
  children,
  actions,
}: {
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="contents nav:col-span-5 nav:grid nav:grid-cols-1 nav:gap-8 nav:rounded-lg nav:bg-surface nav:p-6 wide:p-8">
      <div className="grid grid-cols-1 gap-6 max-nav:rounded-lg max-nav:bg-surface max-nav:px-4 max-nav:py-4 compact:max-nav:px-5">
        {children}
      </div>
      <div className="flex gap-3 max-nav:sticky max-nav:bottom-0 max-nav:z-10 max-nav:-mx-4 max-nav:mt-auto max-nav:border-t max-nav:border-hairline max-nav:bg-canvas max-nav:px-4 max-nav:pt-3 max-nav:pb-sheet">
        {actions}
      </div>
    </div>
  );
}

function Summary({ offer, held }: { offer: Offer; held: bigint | undefined }) {
  const { amount, action, minOut, outcome } = offer.intent;
  const label = outcomeLabels[outcome]();
  const buy = action === "buy";
  const summary = useRef<HTMLDListElement>(null);

  useEffect(() => {
    summary.current?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <dl
      ref={summary}
      className="grid scroll-mt-10 gap-5 tabular-nums wrap-anywhere nav:gap-6"
    >
      <div className="flex justify-between gap-2">
        <dt>{buy ? m.buy() : m.sell_position()}</dt>
        <dd>{label}</dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>{buy ? m.cost() : m.give_up()}</dt>
        <dd>{dollars(amount)}</dd>
      </div>
      <div className="flex justify-between gap-2 text-caption text-secondary">
        <dt>{m.included_fee()}</dt>
        <dd>{dollars(offer.fee, "up")}</dd>
      </div>
      <div className="grid gap-2 border-t border-hairline pt-6">
        <dt>{buy ? m.if_wins({ outcome: label }) : m.net_sale()}</dt>
        <dd className="text-headline">{dollars(minOut)}</dd>
      </div>
      {!buy && held !== undefined && (
        <div className="flex justify-between gap-2">
          <dt>{m.remaining_win()}</dt>
          <dd>{dollars(held - amount)}</dd>
        </div>
      )}
    </dl>
  );
}

export function TradePanel({
  market,
  end,
  now,
  closed,
  onClosed,
  roundAction,
}: PanelProps) {
  const [action, setAction] = useState<TradeOrder["action"]>("buy");
  const [outcome, setOutcome] = useState<TradeOrder["outcome"]>("Yes");
  const [input, setInput] = useState<string | null>("2");

  const [account, setAccount] = useState<Session | null>();

  const [unavailable, setUnavailable] = useState<Failure | null>(null);
  const owner = account?.owner;
  const balances = account?.balances;
  const [retry, setRetry] = useState(0);
  const [problem, setProblem] = useState<{ error: Failure } | null>(null);
  const [offer, setOffer] = useState<Offer>();
  const [busy, setBusy] = useState(false);
  const [signed, setSigned] = useState(false);
  const buy = action === "buy";
  const held = balances?.[outcome];

  const full = input === null && held ? held : null;
  const belowCent = full !== null && full < CENT;

  const value = full
    ? dollarAmount(belowCent ? CENT : full, "down")
    : (input ?? "");

  const amount = full ?? enteredDollars(value);

  const invalid = value !== "" && amount === null;
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (problem) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [problem]);

  useEffect(() => {
    if (!market) return;
    let current = true;
    void loadAccount(market)
      .then((data) => {
        if (!current) return;

        if (data && "error" in data) setUnavailable(data.error);
        else setAccount(data);
      })
      .catch(() => {
        if (current) setUnavailable("LedgerUnavailable");
      });

    return () => {
      current = false;
    };
  }, [market, retry]);

  useEffect(() => {
    const pick = Option.liftThrowable(() =>
      sessionStorage.getItem("return-pick"),
    )().pipe(Option.flatMap(Schema.decodeUnknownOption(SavedPick)));

    if (Option.isSome(pick)) {
      sessionStorage.removeItem("return-pick");
      setOutcome(pick.value.outcome);
      setInput(pick.value.input);
    }
  }, []);

  function edit() {
    setOffer(undefined);
    setSigned(false);
    setProblem(null);
  }

  async function review() {
    if (!market || amount === null || busy || closed) return;
    edit();

    if (account === undefined) return;

    if (balances && amount > (buy ? balances.cash : balances[outcome])) {
      setProblem({ error: buy ? "cash" : "holding" });

      return;
    }

    setBusy(true);

    try {
      const { requestOffer } = await import("./offer");

      const result = await requestOffer(
        { market, action, outcome, amount },
        end,
        owner,
      );

      if ("error" in result) {
        if (result.error === "closed") onClosed();
        else setProblem(result);
      } else setOffer(result);
    } catch {
      setProblem({ error: "LedgerUnavailable" });
    } finally {
      setBusy(false);
    }
  }

  async function sign() {
    if (
      !offer?.confirm ||
      busy ||
      signed ||
      BigInt(Math.floor(Date.now() / 1000)) >= offer.intent.expiresAt
    )
      return;
    setBusy(true);

    try {
      const failure = await offer.confirm();

      if (failure) {
        setProblem({ error: failure });
        setOffer(undefined);
      } else setSigned(true);
    } catch {
      setOffer(undefined);
      setProblem({ error: "signing" });
    } finally {
      setBusy(false);
    }
  }

  if (offer) {
    const { intent } = offer;
    const expires = intent.expiresAt - now;

    const actionLabel =
      intent.action === "buy"
        ? m.buy_for({
            outcome: outcomeLabels[intent.outcome](),
            amount: dollars(intent.amount),
          })
        : m.sell_for({ amount: dollars(intent.minOut) });

    const expired = expires <= 0n;
    const pending = !signed && !closed && !busy;

    return (
      <TradeCard
        actions={
          <>
            <Button
              disabled={busy}
              tone="outline"
              className="min-h-14 grow"
              onClick={edit}
            >
              {signed ? m.done() : m.edit_pick()}
            </Button>
            {!busy && closed && roundAction}
            {pending && expired && (
              <Button className="min-h-14 grow" onClick={() => void review()}>
                {m.review_again()}
              </Button>
            )}
            {pending && !expired && (
              <Button
                disabled={!offer.confirm}
                className="min-h-14 grow wrap-anywhere disabled:opacity-50"
                onClick={() => void sign()}
              >
                <Fingerprint className="max-compact:hidden" />
                {actionLabel}
              </Button>
            )}
          </>
        }
      >
        <Summary offer={offer} held={held} />
        <div
          role="status"
          className="text-caption text-secondary tabular-nums empty:hidden"
        >
          {busy
            ? m.waiting_device()
            : pending && !expired
              ? m.expires({ time: expires + " s" })
              : null}
        </div>
      </TradeCard>
    );
  }

  return (
    <TradeCard
      actions={
        roundAction ??
        (unavailable ? (
          <Button
            className="min-h-14 flex-1"
            onClick={() => {
              setUnavailable(null);
              setRetry((count) => count + 1);
            }}
          >
            {m.check_round()}
          </Button>
        ) : (
          <Button
            disabled={
              !market ||
              closed ||
              busy ||
              amount === null ||
              account === undefined
            }
            className="min-h-14 flex-1 disabled:opacity-50"
            onClick={() => void review()}
          >
            {busy
              ? m.checking_price()
              : market && account === undefined
                ? m.reading_cash()
                : m.get_price()}
          </Button>
        ))
      }
    >
      <InlineTabs
        disabled={busy}
        label={m.trade()}
        value={action}
        options={[
          { value: "buy", label: m.buy() },
          { value: "sell", label: m.sell_position() },
        ]}
        onChange={(next) => {
          edit();
          setAction(next);
          setInput(next === "buy" ? "2" : null);
        }}
      >
        <fieldset
          inert={busy}
          disabled={busy}
          className="grid min-w-0 gap-6 pt-2 nav:gap-8"
        >
          <Segments
            variant="choice"
            label={m.outcome()}
            value={outcome}
            options={[
              {
                value: "Yes",
                label: (
                  <>
                    <ArrowUpRight size={18} />
                    {m.yes()}
                  </>
                ),
              },
              {
                value: "No",
                label: (
                  <>
                    <ArrowDownRight size={18} />
                    {m.no()}
                  </>
                ),
              },
            ]}
            onChange={(next) => {
              edit();
              setOutcome(next);

              if (!buy) setInput(null);
            }}
          />
          <CurrencyField
            prefix={belowCent ? "<$" : "$"}
            description={belowCent ? m.less_than_cent() : undefined}
            label={buy ? m.cost() : m.give_up()}
            value={value}
            invalid={invalid}
            onChange={(next) => {
              edit();
              setInput(next);
            }}
          />
          <div className="flex flex-wrap gap-2">
            {["1", "2", "5", "10"].map((preset) => (
              <Button
                key={preset}
                className="flex-1"
                size="small"
                tone={value === preset ? "contrast" : "outline"}
                aria-pressed={value === preset}
                onClick={() => {
                  edit();
                  setInput(preset);
                }}
              >
                ${preset}
              </Button>
            ))}
            {!buy && held !== undefined && held > 0n && (
              <Button
                tone={full ? "contrast" : "outline"}
                aria-pressed={full !== null}
                size="small"
                onClick={() => {
                  edit();
                  setInput(null);
                }}
              >
                {m.full()}
              </Button>
            )}
          </div>
          {balances && (
            <p className="flex justify-between gap-2 text-caption text-secondary tabular-nums nav:border-t nav:border-hairline nav:pt-5">
              {buy ? m.available() : m.payout()}
              <span>{dollars(buy ? balances.cash : balances[outcome])}</span>
            </p>
          )}
        </fieldset>
        <div
          role="status"
          ref={feedback}
          className={
            busy ? "sr-only" : "text-caption empty:sr-only max-nav:scroll-mb-32"
          }
        >
          {busy
            ? m.checking_price()
            : closed
              ? null
              : invalid
                ? m.invalid_amount()
                : problem
                  ? messages[problem.error]()
                  : null}
        </div>
        {unavailable && !closed && (
          <p role="alert">{messages[unavailable]()}</p>
        )}
      </InlineTabs>
      {buy && !owner && (
        <section className="grid min-h-28 content-center gap-1 border-t border-hairline pt-2 text-caption text-secondary">
          <Suspense fallback={null}>
            <Onboarding pick={JSON.stringify({ outcome, input: value })} />
          </Suspense>
        </section>
      )}
    </TradeCard>
  );
}
