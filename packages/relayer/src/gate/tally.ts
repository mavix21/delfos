import type { SponsorshipAnswer } from "../answer.ts";

export type Pool = "source" | "quotes" | "trades" | "registrations" | "returns";

export class Tally {
  #counts = new Map<string, number>();
  #reporting = false;
  #admitted = false;

  answer(answer: SponsorshipAnswer) {
    this.#count(
      "reason" in answer ? `${answer._tag}.${answer.reason}` : answer._tag,
    );
  }

  throttled(pool: Pool) {
    this.#count(`Throttled.${pool}`);
  }

  admitted() {
    this.#admitted = true;
  }

  startReport() {
    if (this.#reporting || this.#counts.size === 0) return false;

    this.#reporting = true;

    return true;
  }

  finishReport() {
    const report = {
      answers: Object.fromEntries(this.#counts),
      admitted: this.#admitted,
    };

    this.#counts.clear();
    this.#reporting = false;
    this.#admitted = false;

    return report;
  }

  #count(event: string) {
    this.#counts.set(event, (this.#counts.get(event) ?? 0) + 1);
  }
}
