import type { TradeOrder } from "@delfos/account/trade";
import { Button } from "@delfos/ui/components/button";
import { SkeletonText } from "@delfos/ui/components/loading";
import { Dialog } from "@delfos/ui/components/overlays";
import { CircleHelp, Fingerprint } from "lucide-react";
import {
  type Dispatch,
  type ReactElement,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";

import { m } from "../paraglide/messages.js";
import { AccountSkeleton, CashSkeleton } from "./account-skeleton";
import { Cash } from "./cash";
import type { AccountView } from "./offer";
import {
  beginSetup,
  forgetAccount,
  isChallenge,
  openSetup,
  savePasskey,
  setupFailure,
  type Setup,
} from "./passkey";
import type { Pick } from "./pick";
import { signIn } from "./sign-in";
import { isCredit } from "./use-setup";

const feedback = {
  funding: m.credit_pending,
  funded: m.credit_added,
  unfunded: m.credit_unavailable,
  retry: m.setup_retry,
  pending: m.setup_pending,
  provider: m.other_provider,
  unavailable: m.release_error,
  unrecognized: m.sign_in_failed,
  cancelled: m.cancelled_error,
  guest: m.test_disclaimer,
};

const canStart = new Set<Setup>([
  "guest",
  "provider",
  "unavailable",
  "unrecognized",
  "cancelled",
]);

function AboutPasskeys({ trigger }: { trigger: ReactElement }) {
  return (
    <Dialog title={m.about_passkeys()} closeLabel={m.close()} trigger={trigger}>
      <div className="grid gap-4 text-body">
        <p>{m.passkey_sync()}</p>
        <p>{m.passkey_access()}</p>
        <p>{m.passkey_recovery()}</p>
        <p>{m.passkey_info()}</p>
      </div>
    </Dialog>
  );
}

export default function Onboarding({
  pick,
  setup,
  setSetup,
  account,
  showHoldings,
  view,
  unread,
  onChange,
}: {
  pick: Pick;
  setup: Setup | undefined;
  setSetup: Dispatch<SetStateAction<Setup | undefined>>;
  account: TradeOrder["market"] | null | undefined;
  showHoldings: boolean;
  view: AccountView | undefined;
  unread: string | undefined;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function proceed(work: Promise<Setup>) {
    setBusy(true);
    setSetup(await work.catch(setupFailure));
    setBusy(false);
    onChange();
  }

  const challenge = useRef<HTMLDivElement>(null);

  useEffect(() => {
    challenge.current?.scrollIntoView({ block: "nearest" });
  }, [setup]);

  if (account) {
    const credit =
      setup && setup !== "saved" && !isChallenge(setup) && isCredit(setup)
        ? feedback[setup]()
        : undefined;

    return (
      <Cash
        showHoldings={showHoldings}
        view={view}
        unread={unread}
        credit={credit}
        isCrediting={setup === "funding"}
        onForget={() => proceed(forgetAccount())}
      />
    );
  }

  if (!setup) return <AccountSkeleton account={account} />;

  if (setup === "saved" || setup === "pending")
    return (
      <>
        <CashSkeleton />
        {setup === "pending" && (
          <p role="status" className="flex min-h-11 items-center gap-2">
            <SkeletonText
              filler={feedback.pending()}
              label={feedback.pending()}
            />
          </p>
        )}
      </>
    );

  if (isChallenge(setup)) {
    return (
      <>
        <AboutPasskeys
          trigger={
            <Button
              size="text"
              tone="plain"
              className="justify-self-start"
              disabled={busy}
            >
              <CircleHelp size={16} />
              {m.about_passkeys()}
            </Button>
          }
        />
        <div ref={challenge} className="flex scroll-mb-44 gap-2">
          <Button
            tone="outline"
            disabled={busy}
            onClick={() => setSetup("guest")}
          >
            {m.setup_cancel()}
          </Button>
          <Button
            className="grow"
            pendingAnnouncement={m.setup_pending()}
            onClick={() => proceed(savePasskey(setup))}
          >
            <Fingerprint size={18} className="max-compact:hidden" />
            {m.save_passkey()}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="flex min-h-11 items-center">
          {feedback[setup]()}
        </p>
        {canStart.has(setup) && (
          <AboutPasskeys
            trigger={
              <Button size="icon" tone="ghost" aria-label={m.about_passkeys()}>
                <CircleHelp size={20} />
              </Button>
            }
          />
        )}
      </div>
      {setup === "retry" ? (
        <Button
          tone="outline"
          pendingAnnouncement={m.setup_pending()}
          onClick={() => proceed(openSetup())}
        >
          {m.check_setup()}
        </Button>
      ) : (
        canStart.has(setup) && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              tone="outline"
              className="grow"
              disabled={busy}
              pendingAnnouncement={m.setup_pending()}
              onClick={() => proceed(beginSetup(pick))}
            >
              {m.try_test_money()}
            </Button>
            <Button
              size="small"
              tone="outline"
              className="grow"
              disabled={busy}
              pendingAnnouncement={m.waiting_device()}
              onClick={() => proceed(signIn())}
            >
              {m.sign_in()}
            </Button>
          </div>
        )
      )}
    </>
  );
}
