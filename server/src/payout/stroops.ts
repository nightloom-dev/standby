// Gaian sends amounts as decimals ("108.5"); the chain counts stroops (7 decimals, line.md §1).

const DECIMALS = 7;

/**
 * Exact stroops of a plain non-negative decimal: "108.5" → 1085000000n. Integer math only.
 * Null when the text is not such a decimal or is finer than one stroop: nothing is rounded.
 */
export function toStroops(decimal: string): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) return null;
  const [, whole = "", fraction = ""] = match;
  if (/[1-9]/.test(fraction.slice(DECIMALS))) return null;
  return BigInt(whole) * 10n ** BigInt(DECIMALS) + BigInt(fraction.slice(0, DECIMALS).padEnd(DECIMALS, "0"));
}
