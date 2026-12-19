import { expect, test } from "vitest";
import {
  capInUsdc,
  fiatOf,
  formatCap,
  formatDelta,
  formatFiat,
  formatPercent,
  formatPrice,
  formatUnits,
  formatUsdc,
  fraction,
  parseUnits,
  roomOf,
} from "./index.ts";

test("stroops are written with two decimals and grouped thousands", () => {
  expect(formatUsdc("1085000000")).toBe("108.50");
  expect(formatUsdc("0")).toBe("0.00");
  expect(formatUsdc("1")).toBe("0.00");
  expect(formatUsdc("12345678900000")).toBe("1,234,567.89");
});

test("rounding is half away from zero and carries into the whole part", () => {
  expect(formatUsdc("49999")).toBe("0.00");
  expect(formatUsdc("50000")).toBe("0.01");
  expect(formatUsdc("9999950000")).toBe("1,000.00");
  expect(formatDelta("-50000")).toBe("\u22120.01");
});

test("an exact figure keeps its stroops and drops trailing zeros down to two decimals", () => {
  expect(formatUsdc("1230769240", 7)).toBe("123.076924");
  expect(formatUsdc("500000000", 7)).toBe("50.00");
  expect(formatUsdc("1", 7)).toBe("0.0000001");
});

test("values beyond 2^53 keep every digit", () => {
  expect(formatUsdc("90071992547409930000001", 7)).toBe("9,007,199,254,740,993.0000001");
});

test("a delta always shows its sign, and a rounded zero has none", () => {
  expect(formatDelta("230769240")).toBe("+23.08");
  expect(formatDelta("-375000000")).toBe("\u221237.50");
  expect(formatDelta("0")).toBe("0.00");
  expect(formatDelta("-1")).toBe("0.00");
});

test("a cap is written in its own currency", () => {
  expect(formatCap({ currency: "EUR", amount: "1200000000" })).toBe("€120.00");
  expect(formatCap({ currency: "GBP", amount: "800000000" })).toBe("£80.00");
  expect(formatCap({ currency: "CAD", amount: "1500000000" })).toBe("CA$150.00");
  expect(formatCap({ currency: "XAU", amount: "120000000" })).toBe("12.00 XAU");
  expect(formatCap({ currency: "not a ticker", amount: "10000000" })).toBe("1.00 not a ticker");
});

test("a server decimal is written at its own precision, however many digits it has", () => {
  expect(formatFiat("1500", "PHP")).toBe("₱1,500.00");
  expect(formatFiat("58.42", "PHP")).toBe("₱58.42");
  // More than 7 decimals used to fall through parseUnits and show as zero.
  expect(formatFiat("58.123456789", "PHP")).toBe("₱58.12");
  expect(formatFiat("0.005", "PHP")).toBe("₱0.01");
  expect(formatFiat("12,5", "PHP")).toBe("12,5 PHP");
});

test("a cap converts by the contract's formula, rounded down (line.md §4)", () => {
  const eur = { price: "108500000000000", timestamp: 1_797_669_000 };
  expect(capInUsdc({ currency: "EUR", amount: "1000000000" }, eur)).toBe("1085000000");
  expect(capInUsdc({ currency: "EUR", amount: "1" }, eur)).toBe("1");
  expect(capInUsdc({ currency: "EUR", amount: "3" }, { ...eur, price: "33333333333333" })).toBe("0");
  expect(capInUsdc({ currency: "USD", amount: "250000000" }, null)).toBe("250000000");
  expect(capInUsdc({ currency: "PHP", amount: "250000000" }, null)).toBeNull();
  expect(formatPrice(eur)).toBe("1.0850");
});

test("percent and bar fraction use integer math and survive a zero whole", () => {
  expect(formatPercent(4000, 10_000)).toBe("40");
  expect(formatPercent(1, 3)).toBe("33.3");
  expect(formatPercent("5", "0")).toBe("0");
  expect(fraction("434000000", "3000000000")).toBeCloseTo(0.1446, 4);
  expect(fraction("5", "0")).toBe(0);
  expect(fraction("9", "3")).toBe(1);
  expect(formatUnits("15", 1, { min: 0, max: 0 })).toBe("2");
});

test("a typed decimal becomes fixed-point, and anything else is refused", () => {
  expect(parseUnits("120.5", 7)).toBe(1_205_000_000n);
  expect(parseUnits(" 7 ", 7)).toBe(70_000_000n);
  expect(parseUnits("0.0000001", 7)).toBe(1n);
  expect(parseUnits("1.", 2)).toBe(100n);
  expect(parseUnits("0.00000001", 7)).toBeNull();
  expect(parseUnits("-1", 7)).toBeNull();
  expect(parseUnits("1e3", 7)).toBeNull();
  expect(parseUnits("", 7)).toBeNull();
});

test("USDC turns into fiat at a Gaian rate without a float", () => {
  expect(fiatOf("1085000000", "58.42")).toBe(63_385_700_000n);
  expect(formatCap({ currency: "PHP", amount: fiatOf("1085000000", "58.42").toString() })).toBe("₱6,338.57");
  expect(fiatOf("10000000", "1")).toBe(10_000_000n);
});

test("a payer's room is the smallest of cap left, balance and allowance, never negative", () => {
  const price = { price: "108500000000000", timestamp: 0 };
  const payer = { cap: { currency: "EUR", amount: "1200000000" }, balance: "4125000000", allowance: "961076922" };
  expect(roomOf(payer, "82461539", price)).toBe(961_076_922n);
  expect(roomOf(payer, "1302000000", price)).toBe(0n);
  expect(roomOf({ ...payer, balance: "0" }, "0", price)).toBe(0n);
  expect(roomOf(payer, "0", null)).toBeNull();
});
