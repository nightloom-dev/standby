import { describe, expect, it } from "vitest";
import { toStroops } from "./stroops.ts";

describe("toStroops", () => {
  it.each<[string, bigint]>([
    ["108.5", 1_085_000_000n],
    ["9.8765432", 98_765_432n],
    ["0.0000001", 1n],
    ["7", 70_000_000n],
    ["0", 0n],
    ["1.50000000000", 15_000_000n],
    // Past the 53 bits of a JS number: the conversion never goes through one.
    ["922337203685.4775807", 9_223_372_036_854_775_807n],
  ])("%s is exactly %d stroops", (decimal, stroops) => {
    expect(toStroops(decimal)).toBe(stroops);
  });

  it.each(["0.00000001", "1.23456789", "-1", "+1", "1e-7", "1,5", ".5", "5.", " 1", "", "abc", "0x10"])(
    "%j is no amount in whole stroops",
    (decimal) => {
      expect(toStroops(decimal)).toBeNull();
    },
  );
});
