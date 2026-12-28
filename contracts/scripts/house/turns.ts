import { Effect, Semaphore } from "effect";

const turns = new Map<string, Semaphore.Semaphore>();

export const inTurn =
  (signer: string) =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const turn = turns.get(signer) ?? Semaphore.makeUnsafe(1);

      turns.set(signer, turn);

      return Semaphore.withPermit(turn, work);
    });
