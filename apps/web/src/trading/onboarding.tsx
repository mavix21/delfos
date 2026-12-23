import { Button } from "@delfos/ui/components/button";
import { Fingerprint } from "lucide-react";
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

  const ready = isChallenge(setup);
  const retry = setup === "retry";

  async function proceed(work: Promise<Setup>) {
    setBusy(true);
    setSetup(await work.catch(setupFailure));
    setBusy(false);
  }

  return (
    <section className="grid gap-3 border-t border-hairline pt-5 text-caption text-secondary">
      {ready ? (
        <>
          <p>{m.passkey_info()}</p>
          <p>{m.passkey_access()}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              tone="outline"
              disabled={busy}
              onClick={() => setSetup("guest")}
            >
              {m.setup_cancel()}
            </Button>
            <Button
              className="grow"
              disabled={busy}
              onClick={() => void proceed(savePasskey(setup))}
            >
              <Fingerprint size={18} />
              {busy ? m.setup_pending() : m.save_passkey()}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p role="status">{feedback[setup]()}</p>
          {setup !== "saved" && setup !== "pending" && (
            <Button
              tone="outline"
              disabled={busy}
              onClick={() =>
                void proceed(retry ? openSetup() : beginSetup(pick))
              }
            >
              <Fingerprint size={18} />
              {retry ? m.check_setup() : m.try_test_money()}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
