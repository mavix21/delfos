import type { Direction } from "@delfos/account/anchor";
import { useEffect, useRef, useState } from "react";

import type { Account, TransferRecord } from "./record";
import type { Sighting, TransferFailure, TransferProblem } from "./transfer";

const LOOK_AGAIN = 3000;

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
  const [isWorking, setWorking] = useState(false);
  const page = useRef<Window | null>(null);

  const id = record?.id;
  const signed = record?.hash ? undefined : record?.signed;
  const isOver = Boolean(record && sighting && isFinished(record, sighting));
  const isSignedOut = failure === "signed-out";
  const hasMoved = Boolean(record?.hash) || Boolean(sighting?.arrived);

  useEffect(() => {
    setRecord(undefined);
    setSighting(undefined);
    setFailure(undefined);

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
      const { lookUpTransfer, storedTransfer } = await load();
      const stored = await storedTransfer(owner);

      if (!current) return;
      setRecord(stored);

      if (!stored) return setSighting(undefined);

      const seen = await lookUpTransfer(owner, stored);

      if (!current) return;

      if ("problem" in seen) setFailure(seen.problem);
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
  }, [account, id, isOver, isSignedOut]);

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
        setFailure(result.problem);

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

  async function begin(owner: Account, direction: Direction) {
    return work(async () => {
      const { beginTransfer, lookUpTransfer } = await load();
      const opened = await beginTransfer(owner, direction);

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
    begin: async (direction: Direction) => {
      if (account) await begin(account, direction);
    },
    openPage: async () => {
      if (!account || !record) return;
      page.current?.close();
      const opened = window.open("about:blank");
      page.current = opened;

      const ready =
        Date.now() < record.pageOpensUntil
          ? record
          : await begin(account, record.direction);

      if (!ready) return opened?.close();

      if (opened) opened.location.replace(ready.page);
      else window.location.assign(ready.page);
    },
    signInAgain: async () => {
      if (!account) return;
      const { signInAgain } = await load();
      const signedIn = await signInAgain(account);

      if (signedIn === null) setFailure(undefined);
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
    },
  };
}

export type Transfer = ReturnType<typeof useTransfer>;
