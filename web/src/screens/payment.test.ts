import type { PayStatusResponse } from "@standby/api";
import { afterEach, expect, test, vi } from "vitest";
import { createFixturePorts } from "../../fixtures/ports.ts";
import { PortError, type Ports, type Spend } from "../ports.ts";
import { newPayment, pay, POLL_LIMIT_MS } from "./payment.ts";

const ORDER = { orderId: "order-1", settlementAmount: "25.7262", amountStroops: "257262000" };
const SPEND: Spend = { spendId: 3, lineId: 1, amount: "257262000", orderRef: "order-1", shares: [], status: "pending", txHash: "spend-tx", timeMs: 0 };
const status = (outcome: PayStatusResponse["outcome"]): PayStatusResponse => ({
  spendId: 3,
  paymentTxHash: "pay-tx",
  status: outcome === "pending" ? 4 : 10,
  statusLabel: outcome,
  outcome,
  settleTxHash: outcome === "pending" ? null : "settle-tx",
});
const request = { lineId: 1, quoteId: "quote-1", fail: false };
const live = { onStep: () => undefined, alive: () => true };

/** The fixture ports with the pay calls counted: the spend lands on the fake chain when signed. */
function counted() {
  const chain: Spend[] = [];
  const base = createFixturePorts();
  const payOrder = vi.fn<Ports["payOrder"]>(async () => ORDER);
  const signAndSubmit = vi.fn<Ports["wallet"]["signAndSubmit"]>(async () => {
    chain.push(SPEND);
    return { txHash: SPEND.txHash, id: SPEND.spendId };
  });
  const paySend = vi.fn<Ports["paySend"]>(async () => ({ paymentTxHash: "pay-tx", verify: { status: 1 } }));
  const payStatus = vi.fn<Ports["payStatus"]>(async () => status("paid"));
  const ports: Ports = { ...base, payOrder, paySend, payStatus, spends: async () => chain, wallet: { ...base.wallet, signAndSubmit } };
  return { ports, chain, payOrder, signAndSubmit, paySend, payStatus };
}

afterEach(() => {
  vi.useRealTimers();
});

test("a send that fails is retried alone: one order, one spend signed", async () => {
  const { ports, payOrder, signAndSubmit, paySend } = counted();
  paySend.mockRejectedValueOnce(new PortError("UPSTREAM", "Gaian timed out"));
  const payment = newPayment();
  await expect(pay(ports, request, payment, live)).rejects.toThrow("Gaian timed out");
  const done = await pay(ports, request, payment, live);
  expect(payOrder).toHaveBeenCalledTimes(1);
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
  expect(paySend).toHaveBeenCalledTimes(2);
  expect(done.spend.txHash).toBe("spend-tx");
  expect(done.pay?.outcome).toBe("paid");
});

test("a signature lost on the way back is found on-chain, not asked for again", async () => {
  const { ports, chain, signAndSubmit } = counted();
  signAndSubmit.mockImplementationOnce(async () => {
    chain.push(SPEND);
    throw new PortError("NETWORK", "The answer never came");
  });
  const payment = newPayment();
  await expect(pay(ports, request, payment, live)).rejects.toThrow("The answer never came");
  await pay(ports, request, payment, live);
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
  expect(payment.spendTxHash).toBe("spend-tx");
});

test("the poll rides out two failed reads, then shows a pending receipt after 120 s", async () => {
  vi.useFakeTimers();
  const { ports, payStatus } = counted();
  payStatus
    .mockRejectedValueOnce(new PortError("NETWORK", "offline"))
    .mockRejectedValueOnce(new PortError("NETWORK", "offline"))
    .mockResolvedValue(status("pending"));
  const done = pay(ports, request, newPayment(), live);
  await vi.advanceTimersByTimeAsync(POLL_LIMIT_MS + 5000);
  const result = await done;
  expect(result.pay?.outcome).toBe("pending");
  expect(result.spend.status).toBe("pending");
  expect(payStatus.mock.calls.length).toBeGreaterThan(50);
});

test("three failed reads in a row end the poll with the error", async () => {
  vi.useFakeTimers();
  const { ports, payStatus } = counted();
  payStatus.mockRejectedValue(new PortError("NETWORK", "offline"));
  const done = expect(pay(ports, request, newPayment(), live)).rejects.toThrow("offline");
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(payStatus).toHaveBeenCalledTimes(3);
});
