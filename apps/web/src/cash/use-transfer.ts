import type { Direction } from "@delfos/account/anchor";
import { useCallback, useEffect, useRef, useState } from "react";

import type { Account, TransferRecord } from "./record";
import type { Sighting, TransferFailure, TransferProblem } from "./transfer";

const LOOK_AGAIN = 3000;

const PAGE_LIFETIME = 540_000;

const load = () => import("./transfer");

const finished = new Set<Sighting["progress"]>([
  "completed",
  "refunded",
  "failed",
]);

function isFinished(record: TransferRecord, sighting: Sighting) {
  if (record.signed && !record.hash) return false;

  return (
    finished.has(sighting.progress) &&
    (record.direction === "withdraw" ||
      sighting.progress !== "completed" ||
      sighting.arrived !== null)
  );
}

export function useTransfer(account: Account | null, onMoved: () => void) {
  const [record, setRecord] = useState<TransferRecord | null>();
  const [sighting, setSighting] = useState<Sighting>();
  const [failure, setFailure] = useState<TransferFailure>();
  const [isSignedOut, setSignedOut] = useState(false);
  const [isWorking, setWorking] = useState(false);
  const page = useRef<Window | null>(null);

  const id = record?.id;
  const signed = record?.hash ? undefined : record?.signed;
  const isOver = Boolean(record && sighting && isFinished(record, sighting));
  const hasMoved = Boolean(record?.hash) || Boolean(sighting?.arrived);

  const report = useCallback((problem: TransferFailure) => {
    if (problem === "signed-out") {
      setSignedOut(true);
      setFailure(undefined);
    } else setFailure(problem);
  }, []);

  useEffect(() => {
    setRecord(undefined);
    setSighting(undefined);
    setFailure(undefined);
    setSignedOut(false);

    if (!account) return;
    let current = true;

    void load()
      .then(({ storedTransfer }) => storedTransfer(account))
      .catch(() => null)
      .then((stored) => {
        if (current) setRecord(stored);
      });

    return () => {
      current = false;
    };
  }, [account]);

  useEffect(() => {
    if (!account || !id || isOver || isSignedOut) return;
    let current = true;
    let timer: number | undefined;

    async function look(owner: Account) {
      const { keepFormSent, lookUpTransfer, storedTransfer } = await load();
      const stored = await storedTransfer(owner);

      if (!current) return;
      setRecord(stored);

      if (!stored) return setSighting(undefined);

      const seen = await lookUpTransfer(owner, stored);

      const isNewlySent =
        "progress" in seen && seen.progress !== "form" && !stored.formSentAt;

      const kept = isNewlySent
        ? await keepFormSent(owner, stored.id)
        : undefined;

      if (!current) return;

      if (kept !== undefined) setRecord(kept);

      if ("problem" in seen) report(seen.problem);
      else {
        setSighting(seen);
        setFailure((last) => (last === "unreachable" ? undefined : last));

        if (seen.progress !== "form") {
          page.current?.close();
          page.current = null;
        }
      }
    }

    const lookAgain = () =>
      void look(account)
        .catch(() => {
          if (current) setFailure("unreachable");
        })
        .finally(() => {
          if (current) timer = window.setTimeout(lookAgain, LOOK_AGAIN);
        });

    lookAgain();

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [account, id, isOver, isSignedOut, report]);

  useEffect(() => {
    if (!account || !id || !signed) return;
    let current = true;

    void load()
      .then(async ({ sendWithdrawal, storedTransfer }) => {
        const sent = await sendWithdrawal(account, id, signed);
        const stored = await storedTransfer(account);

        if (!current) return;
        setRecord(stored);

        if (sent && "problem" in sent) setFailure(sent.problem);
      })
      .catch(() => {
        if (current) setFailure("unreachable");
      });

    return () => {
      current = false;
    };
  }, [account, id, signed]);

  useEffect(() => {
    if (hasMoved) onMoved();
  }, [hasMoved, onMoved]);

  async function work<T extends object | null>(
    task: () => Promise<T | TransferProblem>,
  ) {
    setWorking(true);

    try {
      const result = await task();

      if (result !== null && "problem" in result) {
        report(result.problem);

        return undefined;
      }

      setFailure(undefined);

      return result;
    } catch {
      setFailure("unreachable");

      return undefined;
    } finally {
      setWorking(false);
    }
  }

  async function open(
    owner: Account,
    direction: Direction,
    how: "beginTransfer" | "renewTransfer",
  ) {
    return work(async () => {
      const cash = await load();
      const { lookUpTransfer } = cash;
      const opened = await cash[how](owner, direction);

      if ("problem" in opened) return opened;
      const seen = await lookUpTransfer(owner, opened);
      setSighting("problem" in seen ? undefined : seen);
      setRecord(opened);

      return opened;
    });
  }

  return {
    record,
    sighting,
    failure,
    isWorking,
    isOver,
    isSignedOut,
    begin: async (direction: Direction) => {
      if (account) await open(account, direction, "beginTransfer");
    },
    openPage: async () => {
      if (!account || !record) return;
      page.current?.close();
      const opened = window.open("about:blank");
      page.current = opened;

      const ready =
        Date.now() < record.startedAt + PAGE_LIFETIME
          ? record
          : await open(account, record.direction, "renewTransfer");

      if (!ready) return opened?.close();

      if (opened) opened.location.replace(ready.page);
      else window.location.assign(ready.page);
    },
    signInAgain: async () => {
      if (!account) return;

      const signedIn = await work(async () =>
        (await load()).signInAgain(account),
      );

      if (signedIn !== undefined) setSignedOut(false);
    },
    withdraw: async () => {
      const withdrawal = sighting?.withdrawal;

      if (!account || !id || !withdrawal) return;

      const kept = await work(async () =>
        (await load()).signWithdrawal(account, id, withdrawal),
      );

      if (kept !== undefined) setRecord(kept);
    },
    clear: async () => {
      if (!account) return;
      page.current?.close();
      page.current = null;
      await (await load()).clearTransfer(account);
      setRecord(null);
      setSighting(undefined);
      setFailure(undefined);
      setSignedOut(false);
    },
  };
}

export type Transfer = ReturnType<typeof useTransfer>;
