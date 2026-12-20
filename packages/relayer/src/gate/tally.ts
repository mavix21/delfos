import type { SponsorshipAnswer } from "../answer.ts";

export type Pool = "source" | "quotes" | "trades";

export class Tally {
  #counts = new Map<string, number>();
  #reporting = false;

  answer(answer: SponsorshipAnswer) {
    this.#count(
      "reason" in answer ? `${answer._tag}.${answer.reason}` : answer._tag,
    );
  }

  throttled(pool: Pool) {
    this.#count(`Throttled.${pool}`);
  }

  startReport() {
    if (this.#reporting || this.#counts.size === 0) return false;

    this.#reporting = true;

    return true;
  }

  finishReport() {
    const counts = Object.fromEntries(this.#counts);

    this.#counts.clear();
    this.#reporting = false;

    return counts;
  }

  #count(event: string) {
    this.#counts.set(event, (this.#counts.get(event) ?? 0) + 1);
  }
}
