// How on-chain amounts are computed and written on screen. Everything here is BigInt on decimal
// strings: an `i128` does not fit a float, and a rounded cent must never come from one.
import type { Cap, FxPrice, Stroops } from "../ports.ts";

/** USDC and every cap currency have 7 decimals (line.md §1). */
export const AMOUNT_DECIMALS = 7;
/** Reflector prices have 14 decimals (line.md §1). */
export const PRICE_DECIMALS = 14;

/**
 * A fixed-point integer as text: "1085000000" with 7 decimals is "108.50".
 * Shows between `min` and `max` fraction digits, rounds half away from zero at `max`,
 * groups thousands with a comma and writes a negative value with a real minus sign.
 */
export function formatUnits(
  value: number | string | bigint,
  decimals: number,
  { min = 2, max = 2 }: { min?: number; max?: number } = {},
): string {
  const signed = BigInt(value);
  const magnitude = signed < 0n ? -signed : signed;
  const kept = Math.min(max, decimals);
  const step = 10n ** BigInt(decimals - kept);
  const rounded = (magnitude + step / 2n) / step;
  const scale = 10n ** BigInt(kept);
  const whole = (rounded / scale).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const fraction = (rounded % scale)
    .toString()
    .padStart(kept, "0")
    .replace(/0+$/, "")
    .padEnd(Math.min(min, kept), "0");
  const sign = signed < 0n && rounded !== 0n ? "\u2212" : "";
  return fraction === "" ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/** Stroops as USDC with two decimals, or up to `max` when the exact figure matters (a share). */
export function formatUsdc(stroops: string | bigint, max = 2): string {
  return formatUnits(stroops, AMOUNT_DECIMALS, { max });
}

/** A signed stroop amount with its sign always written: "+2.31", "−3.75", "0.00". */
export function formatDelta(stroops: string): string {
  const text = formatUsdc(stroops);
  return BigInt(stroops) > 0n ? `+${text}` : text;
}

// The symbol comes from the platform; the digits never pass through a float.
function currencySymbol(currency: string): string | null {
  try {
    const parts = new Intl.NumberFormat("en", { style: "currency", currency }).formatToParts(0);
    const symbol = parts.find((part) => part.type === "currency")?.value;
    return symbol === undefined || symbol === currency ? null : symbol;
  } catch {
    return null;
  }
}

function withSymbol(amount: string, currency: string): string {
  const symbol = currencySymbol(currency);
  return symbol === null ? `${amount} ${currency}` : `${symbol}${amount}`;
}

/** A cap in its own currency: "€120.00", "CA$150.00", or "12.00 XAU" for a ticker without a symbol. */
export function formatCap(cap: Cap): string {
  return withSymbol(formatUnits(cap.amount, AMOUNT_DECIMALS), cap.currency);
}

/**
 * A decimal string as the server sends it ("1500", "58.42", "58.123456789"), in its currency with
 * two decimals. Read at its own precision, so no digit count is too many. Not a decimal: shown as is.
 */
export function formatFiat(decimal: string, currency: string): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) return `${decimal} ${currency}`;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return withSymbol(formatUnits(`${match[1]}${fraction}`, fraction.length), currency);
}

/**
 * The cap in USDC stroops, by the contract's own formula (line.md §4):
 * `cap.amount × price / 10^14`, rounded down. USD skips the oracle. Null without a price.
 */
export function capInUsdc(cap: Cap, price: FxPrice | null): Stroops | null {
  if (cap.currency === "USD") return cap.amount;
  if (price === null) return null;
  return ((BigInt(cap.amount) * BigInt(price.price)) / 10n ** BigInt(PRICE_DECIMALS)).toString();
}

/** A Reflector price as USD per unit with four decimals: "1.0850". */
export function formatPrice(price: FxPrice): string {
  return formatUnits(price.price, PRICE_DECIMALS, { min: 4, max: 4 });
}

/** `part` of `whole` in percent with one decimal at most: "40", "33.3". "0" when `whole` is zero. */
export function formatPercent(part: number | string | bigint, whole: number | string | bigint): string {
  const total = BigInt(whole);
  if (total === 0n) return "0";
  return formatUnits((BigInt(part) * 10_000n) / total, 2, { min: 0, max: 1 });
}

/** `part / whole` as a number from 0 to 1, for the width of a bar only, never for a figure. */
export function fraction(part: string | bigint, whole: string | bigint): number {
  const total = BigInt(whole);
  if (total <= 0n) return 0;
  const basisPoints = (BigInt(part) * 10_000n) / total;
  return Math.min(1, Math.max(0, Number(basisPoints) / 10_000));
}

/**
 * A typed decimal as a fixed-point integer: "120.5" with 7 decimals is 1205000000n.
 * Null when the text is not a plain non-negative decimal or has more fraction digits than `decimals`.
 */
export function parseUnits(text: string, decimals: number): bigint | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text.trim());
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  return BigInt(`${match[1]}${fraction.padEnd(decimals, "0")}`);
}

/**
 * USDC stroops in a fiat currency at `rate` (a Gaian decimal: fiat units per 1 USDC), with 7
 * decimals like every amount here, rounded down. Ready for `formatCap`.
 */
export function fiatOf(stroops: string | bigint, rate: string): bigint {
  const [whole = "0", fraction = ""] = rate.split(".");
  return (BigInt(stroops) * BigInt(`${whole}${fraction}`)) / 10n ** BigInt(fraction.length);
}

/**
 * What a payer can still put into a spend (line.md §5): the cap in USDC less what was drawn,
 * bounded by the wallet balance and the allowance, never below zero. Null without a price.
 */
export function roomOf(payer: { cap: Cap; balance: string; allowance: string }, drawn: string, price: FxPrice | null): bigint | null {
  const capUsdc = capInUsdc(payer.cap, price);
  if (capUsdc === null) return null;
  const room = [BigInt(capUsdc) - BigInt(drawn), BigInt(payer.balance), BigInt(payer.allowance)].reduce((min, value) =>
    value < min ? value : min,
  );
  return room > 0n ? room : 0n;
}
