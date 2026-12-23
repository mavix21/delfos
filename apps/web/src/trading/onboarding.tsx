import { Button } from "@delfos/ui/components/button";
import { Dialog } from "@delfos/ui/components/overlays";
import { CircleHelp, Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";

import { m } from "../paraglide/messages.js";
import {
  beginSetup,
  isChallenge,
  openSetup,
  savePasskey,
  setupFailure,
  type Setup,
} from "./passkey";

const feedback = {
  saved: m.account_saved,
  retry: m.setup_retry,
  pending: m.setup_pending,
  provider: m.other_provider,
  unavailable: m.release_error,
  cancelled: m.cancelled_error,
  guest: m.test_disclaimer,
};

export default function Onboarding({ pick }: { pick: string }) {
  const [setup, setSetup] = useState<Setup>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;

    void openSetup()
      .catch(setupFailure)
      .then((result) => {
        if (current) setSetup(result);
      });

    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (setup !== "pending") return;
    let current = true;

    async function check() {
      const result = await openSetup().catch(setupFailure);

      if (!current) return;

      if (result === "pending") timer = window.setTimeout(check, 5000);
      else setSetup(result);
    }

    let timer = window.setTimeout(check, 5000);

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [setup]);

  if (!setup) return null;

  async function proceed(work: Promise<Setup>) {
    setBusy(true);
    setSetup(await work.catch(setupFailure));
    setBusy(false);
  }

  if (isChallenge(setup)) {
    return (
      <>
        <Dialog
          title={m.about_passkeys()}
          closeLabel={m.close()}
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
        >
          <div className="grid gap-4 text-body">
            <p>{m.passkey_info()}</p>
            <p>{m.passkey_access()}</p>
            <p>{m.passkey_recovery()}</p>
          </div>
        </Dialog>
        <div className="flex gap-2">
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

  const retry = setup === "retry";

  return (
    <>
      <p role="status" className="flex min-h-11 items-center">
        {feedback[setup]()}
      </p>
      {setup !== "saved" && setup !== "pending" && (
        <Button
          tone="outline"
          pendingAnnouncement={m.setup_pending()}
          onClick={() => proceed(retry ? openSetup() : beginSetup(pick))}
        >
          <Fingerprint size={18} />
          {retry ? m.check_setup() : m.try_test_money()}
        </Button>
      )}
    </>
  );
}
