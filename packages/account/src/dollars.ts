const SCALE = 10_000_000n;

export function parseDollars(input: string) {
  if (!/^(?:[0-9]+(?:[.,][0-9]{0,7})?|[.,][0-9]{1,7})$/.test(input))
    return null;

  const [whole = "", fraction = ""] = input.split(/[.,]/);
  const amount = BigInt(whole) * SCALE + BigInt(fraction.padEnd(7, "0"));

  return amount > 0n && amount < 1n << 127n ? amount : null;
}

export const CENT = 100_000n;

export function dollarAmount(amount: bigint, rounding?: "up" | "down"): string {
  const remainder = amount % CENT;

  if (rounding && amount >= CENT && remainder !== 0n) {
    return dollarAmount(amount - remainder + (rounding === "up" ? CENT : 0n));
  }

  const fraction = String(amount % SCALE)
    .padStart(7, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");

  return `${amount / SCALE}.${fraction}`;
}
