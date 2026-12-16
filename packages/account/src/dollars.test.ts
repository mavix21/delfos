import { assert, it } from "@effect/vitest";
import { dollarAmount, parseDollars } from "./dollars.ts";

it("keeps the last fraction of a cent when cashing out a full position", () => {
  const entirePosition = 90_071_992_547_409_931n;

  assert.equal(dollarAmount(entirePosition), "9007199254.7409931");
  assert.equal(parseDollars("9007199254,7409931"), entirePosition);
});

it("rejects precision that would change the amount signed", () => {
  assert.isNull(parseDollars("1.00000001"));
});

it("never promises extra proceeds or hides a fraction of a cent in a fee", () => {
  assert.equal(dollarAmount(19_601_999n, "down"), "1.96");
  assert.equal(dollarAmount(198_000n, "up"), "0.02");
  assert.equal(dollarAmount(9n, "down"), "0.0000009");
});
