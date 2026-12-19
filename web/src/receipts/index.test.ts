import { expect, test } from "vitest";
import { explorerUrl, isReplay, refundNote, replayText, reviewNote, shortId, spendState } from "./index.tsx";

const line = { createdMs: 1_797_400_000_000 };

test("AC-07: an unlock is a replay only when its quake is older than the line", () => {
  expect(isReplay({ timeMs: line.createdMs - 1 }, line)).toBe(true);
  expect(isReplay({ timeMs: line.createdMs - 5 * 86_400_000 }, line)).toBe(true);
  // The contract's rule is strict: `quake.time_ms < created_ms`.
  expect(isReplay({ timeMs: line.createdMs }, line)).toBe(false);
  expect(isReplay({ timeMs: line.createdMs + 1 }, line)).toBe(false);
});

test("the replay label names the real event and its UTC date", () => {
  // 2026-12-14T23:59:59Z: still the 14th in UTC, whatever the machine's time zone.
  const quake = { quakeId: "us7000u6t1", timeMs: Date.UTC(2026, 11, 14, 23, 59, 59) };
  expect(replayText(quake)).toBe("REPLAY · real event us7000u6t1 · 14 Dec 2026");
});

test("hashes and addresses link to stellar.expert on testnet", () => {
  const hash = "9f2c41d7a05b3e8812f4c6a9d0e37b5a1c84f6e2b7d9035a6c1e8f4072d3ab12";
  expect(explorerUrl.tx(hash)).toBe(`https://stellar.expert/explorer/testnet/tx/${hash}`);
  expect(explorerUrl.address("GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5")).toBe(
    "https://stellar.expert/explorer/testnet/account/GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  );
  expect(explorerUrl.address("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA")).toBe(
    "https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  );
});

test("long ids are shortened, short ones are left whole", () => {
  expect(shortId("9f2c41d7a05b3e8812f4c6a9d0e37b5a1c84f6e2b7d9035a6c1e8f4072d3ab12")).toBe("9f2c41…ab12");
  expect(shortId("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", 4, 4)).toBe("CBIE…DAMA");
  expect(shortId("us7000u6t1")).toBe("us7000u6t1");
});

test("review: only a pending spend, and the note says why from what the server gives", () => {
  const review = { spendId: 3, paymentTxHash: "pay-tx", status: 20, statusLabel: "failed", outcome: "review", settleTxHash: null } as const;
  expect(spendState({ status: "pending" }, review)).toBe("review");
  expect(spendState({ status: "refunded" }, review)).toBe("refunded");
  expect(reviewNote(review)).toMatch(/^Gaian closed the order after our payment to it went out\./);
  expect(reviewNote({ ...review, paymentTxHash: null })).toMatch(/no longer passes our checks/);
  expect(reviewNote({ ...review, paymentTxHash: null })).toMatch(/stay held until a person settles it with Gaian\.$/);
});

test("a refund after our payment landed says Standby advanced it; a refund before payment says nothing more", () => {
  const advanced = { spendId: 3, paymentTxHash: "pay-tx", status: 20, statusLabel: "failed", outcome: "refunded", settleTxHash: "settle-tx" } as const;
  expect(refundNote(advanced)).toBe("The payout failed after our payment reached Gaian. Standby advanced the refund: each share is back with its payer.");
  expect(refundNote({ ...advanced, paymentTxHash: null })).toBeNull();
  expect(refundNote({ ...advanced, outcome: "review", settleTxHash: null })).toBeNull();
  expect(refundNote(null)).toBeNull();
});
