import { expect, test } from "vitest";
import { isReplay } from "../src/receipts/index.tsx";
import { createChain, lineState, preview, settle, split, submit } from "./chain.ts";
import { ledger, line, MOM_WALLET, payers, registryQuake, spends, unlocks } from "./family.ts";
import { createPay, SAMPLE_QR } from "./pay.ts";
import { LIVE_QUAKE_ID } from "./quakes.ts";

const sum = (values: string[]): bigint => values.reduce((total, value) => total + BigInt(value), 0n);

/** line.md §2: shares and fair shares add up, drawn adds up to used, the ledger sums to zero. */
function expectConsistent(state: { line: typeof line; ledger: typeof ledger }, all: typeof spends): void {
  const own = all.filter((spend) => spend.lineId === state.line.lineId);
  for (const spend of own) {
    expect(sum(spend.shares.map((share) => share.amount))).toBe(BigInt(spend.amount));
    expect(sum(spend.shares.map((share) => share.fair))).toBe(BigInt(spend.amount));
  }
  const counted = own.filter((spend) => spend.status !== "refunded");
  expect(sum(counted.map((spend) => spend.amount))).toBe(BigInt(state.line.used));
  expect(sum(state.ledger.map((entry) => entry.drawn))).toBe(BigInt(state.line.used));
  expect(sum(state.ledger.map((entry) => entry.delta))).toBe(0n);
  for (const [index, entry] of state.ledger.entries()) {
    const drawn = sum(counted.map((spend) => spend.shares[index]?.amount ?? "0"));
    const fair = sum(counted.map((spend) => spend.shares[index]?.fair ?? "0"));
    expect(entry).toEqual({ payer: entry.payer, drawn: drawn.toString(), delta: (drawn - fair).toString() });
  }
}

test("the fixture family obeys the contract's arithmetic (line.md §2, §5)", () => {
  expectConsistent({ line, ledger }, spends);
  expect(ledger.map((entry) => entry.payer)).toEqual(payers.map((payer) => payer.payer));
});

test("the split is line.md §5's, worked example included", () => {
  const M = 10_000_000n;
  expect(split(100n * M, [4000n, 3500n, 2500n], [100n * M, 10n * M, 100n * M])).toEqual([
    { amount: 553_846_154n, fair: 400_000_000n },
    { amount: 100_000_000n, fair: 350_000_000n },
    { amount: 346_153_846n, fair: 250_000_000n },
  ]);
  expect(split(100n * M, [4000n, 3500n, 2500n], [10n * M, 10n * M, 10n * M])).toBeNull();
});

test("the line waits on standby: its one unlock was a replay, and a live quake near home is confirmed", () => {
  const [replay] = unlocks;
  const quake = replay && registryQuake(replay.quakeId);
  expect(quake && isReplay(quake, line)).toBe(true);
  expect(line.openUntil).toBe(replay?.openUntil);
  expect(line.openUntil * 1000).toBeLessThan(Date.now());
  expect(registryQuake(LIVE_QUAKE_ID)?.timeMs).toBeGreaterThan(line.createdMs);
});

test("unlock, a spend that covers an empty wallet, and its refund keep the books straight", () => {
  const chain = createChain();
  const now = Date.now();
  expect(() => preview(chain, 1, 10_000_000n, now)).toThrow("closed");
  submit(chain, MOM_WALLET, { fn: "unlock", lineId: 1, quakeId: LIVE_QUAKE_ID, proof: { a: new Uint8Array(), b: new Uint8Array(), c: new Uint8Array() } }, now);
  const { id } = submit(chain, MOM_WALLET, { fn: "spend", lineId: 1, amount: "257262000", orderRef: "order" }, now);
  const state = lineState(chain, 1);
  const spend = chain.spends.at(-1);
  // Luis's wallet is empty, so his share is 0 and the other two carry it.
  expect(spend?.shares.map((share) => share.amount)).toEqual(["158315077", "0", "98946923"]);
  expectConsistent(state, chain.spends);
  if (id === null) throw new Error("spend returned no id");
  settle(chain, id, false);
  expectConsistent(state, chain.spends);
  expect(state.line.used).toBe(line.used);
  expect(state.payers[0]?.balance).toBe(payers[0]?.balance);
  expect(() => settle(chain, id, true)).toThrow("settled");
});

test("a sandbox payout that fails after our payment went out is refunded: Standby advances it", () => {
  const chain = createChain();
  const pay = createPay(chain);
  const now = Date.now();
  submit(chain, MOM_WALLET, { fn: "unlock", lineId: 1, quakeId: LIVE_QUAKE_ID, proof: { a: new Uint8Array(), b: new Uint8Array(), c: new Uint8Array() } }, now);
  const quote = pay.payQuote({ lineId: 1, qrString: SAMPLE_QR, fiatAmount: "800" });
  const { orderId, amountStroops, paymentXdr } = pay.payOrder({ quoteId: quote.quoteId, simulate: "fail" });
  const { txHash } = submit(chain, MOM_WALLET, { fn: "spend", lineId: 1, amount: amountStroops, orderRef: orderId }, now);
  expect(() => pay.paySend({ orderId, spendTxHash: txHash, paymentXdr: "another order's XDR" })).toThrow("XDR");
  const { paymentTxHash } = pay.paySend({ orderId, spendTxHash: txHash, paymentXdr });
  expect(pay.payStatus(orderId).outcome).toBe("pending");
  const refunded = pay.payStatus(orderId);
  expect(refunded).toMatchObject({ outcome: "refunded", status: 20, statusLabel: "failed", paymentTxHash, settleTxHash: expect.any(String) });
  // One settle(paid = false): each share is back and the line's used amount is restored.
  expect(chain.spends.at(-1)?.status).toBe("refunded");
  expect(lineState(chain, 1).line.used).toBe(line.used);
  expect(pay.payStatus(orderId)).toEqual(refunded);
});
