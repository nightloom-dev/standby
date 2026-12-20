import type { PayStatusResponse } from "@standby/api";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFixturePorts } from "../../fixtures/ports.ts";
import { PortError, type Ports, SIGNATURE_LEDGERS, type Spend } from "../ports.ts";
import { WalletError } from "../wallet/index.ts";
import { isSigned, newPayment, pay, type PayStep, POLL_LIMIT_MS, POLL_MS } from "./payment.ts";

const LEDGER_MS = 5000;
const status = (outcome: PayStatusResponse["outcome"]): PayStatusResponse => ({
  spendId: 3,
  paymentTxHash: "pay-tx",
  status: outcome === "pending" ? 4 : outcome === "paid" ? 10 : 20,
  statusLabel: outcome,
  outcome,
  settleTxHash: outcome === "paid" || outcome === "refunded" ? "settle-tx" : null,
});
const request = (quoteId = "quote-1") => ({ lineId: 1, quoteId, fail: false });
const live = { onStep: () => undefined, alive: () => true };

/**
 * The fixture ports with the pay calls counted. Each order gets a new id, a signed spend lands on
 * the fake chain under its order_ref, and the ledger closes every 5 s of (fake) time.
 */
function counted() {
  const chain: Spend[] = [];
  const base = createFixturePorts();
  const start = Date.now();
  let orders = 0;
  const landSpend = (orderRef: string) =>
    chain.push({ spendId: chain.length + 3, lineId: 1, amount: "257262000", orderRef, shares: [], status: "pending", txHash: `spend-${orderRef}`, timeMs: Date.now() });
  const payOrder = vi.fn<Ports["payOrder"]>(async () => {
    orders += 1;
    return { orderId: `order-${orders}`, settlementAmount: "25.7262", amountStroops: "257262000", paymentXdr: `xdr-${orders}` };
  });
  const signAndSubmit = vi.fn<Ports["wallet"]["signAndSubmit"]>(async (call) => {
    if (call.fn !== "spend") throw new Error(`unexpected ${call.fn}`);
    landSpend(call.orderRef);
    return { txHash: `spend-${call.orderRef}`, id: chain.length + 2 };
  });
  const paySend = vi.fn<Ports["paySend"]>(async () => ({ paymentTxHash: "pay-tx", verify: { status: 1 } }));
  const payStatus = vi.fn<Ports["payStatus"]>(async () => status("paid"));
  const ports: Ports = {
    ...base,
    health: async () => ({ network: "testnet", latestLedger: 1000 + Math.floor((Date.now() - start) / LEDGER_MS), line: null, quakeRegistry: null, settlementUsdc: null }),
    payOrder,
    paySend,
    payStatus,
    spends: async () => [...chain],
    wallet: { ...base.wallet, signAndSubmit },
  };
  return { ports, chain, landSpend, payOrder, signAndSubmit, paySend, payStatus };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("a send that fails is retried alone: one order, one spend signed", async () => {
  const { ports, payOrder, signAndSubmit, paySend } = counted();
  paySend.mockRejectedValueOnce(new PortError("UPSTREAM", "Gaian timed out"));
  const payment = newPayment();
  await expect(pay(ports, request(), payment, live)).rejects.toThrow("Gaian timed out");
  const done = await pay(ports, request(), payment, live);
  expect(payOrder).toHaveBeenCalledTimes(1);
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
  expect(paySend).toHaveBeenCalledTimes(2);
  expect(done.spend.txHash).toBe("spend-order-1");
  expect(done.pay?.outcome).toBe("paid");
});

test("the order's payment XDR goes back with every send and every status poll", async () => {
  const { ports, paySend, payStatus } = counted();
  await pay(ports, request(), newPayment(), live);
  expect(paySend).toHaveBeenCalledWith({ orderId: "order-1", spendTxHash: "spend-order-1", paymentXdr: "xdr-1" });
  expect(payStatus).toHaveBeenCalledWith("order-1", "xdr-1");
});

test("a relay timeout whose spend lands 5 s later is watched for, never signed again", async () => {
  const { ports, landSpend, signAndSubmit } = counted();
  signAndSubmit.mockImplementationOnce(async () => {
    setTimeout(() => landSpend("order-1"), 5000);
    throw new PortError("UPSTREAM", "Channels did not answer within 30 s");
  });
  const steps: PayStep[] = [];
  const payment = newPayment();
  const done = pay(ports, request(), payment, { onStep: (step) => steps.push(step), alive: () => true });
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await done).spend.txHash).toBe("spend-order-1");
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
  expect(steps).toContain("watch");
});

test("a spend that never lands before its signature expires ends the order: a new quote, a new order, one spend each", async () => {
  const { ports, chain, signAndSubmit } = counted();
  signAndSubmit.mockRejectedValueOnce(new PortError("UPSTREAM", "Channels did not answer within 30 s"));
  const payment = newPayment();
  const lost = expect(pay(ports, request(), payment, live)).rejects.toMatchObject({ code: "SPEND_LOST" });
  // Not before the signature can no longer land.
  await vi.advanceTimersByTimeAsync(SIGNATURE_LEDGERS * LEDGER_MS);
  expect(payment.lost).toBe(false);
  await vi.advanceTimersByTimeAsync(30 * LEDGER_MS);
  await lost;
  // The dead order is never signed again, whatever is pressed.
  await expect(pay(ports, request(), payment, live)).rejects.toMatchObject({ code: "SPEND_LOST" });
  expect(signAndSubmit).toHaveBeenCalledTimes(1);

  await pay(ports, request("quote-2"), newPayment(), live);
  expect(signAndSubmit.mock.calls.map(([call]) => (call.fn === "spend" ? call.orderRef : call.fn))).toEqual(["order-1", "order-2"]);
  expect(chain.map((spend) => spend.orderRef)).toEqual(["order-2"]);
});

test("a closed passkey prompt signed nothing, so the same order may ask again", async () => {
  const { ports, payOrder, signAndSubmit } = counted();
  signAndSubmit.mockRejectedValueOnce(new WalletError("CANCELLED", "NotAllowedError"));
  const payment = newPayment();
  await expect(pay(ports, request(), payment, live)).rejects.toMatchObject({ code: "CANCELLED" });
  expect(payment.watchUntil).toBeNull();
  await pay(ports, request(), payment, live);
  expect(payOrder).toHaveBeenCalledTimes(1);
  expect(signAndSubmit).toHaveBeenCalledTimes(2);
});

test.each([
  ["no wallet", new WalletError("NO_WALLET", "Wallet not connected")],
  ["a 403 from /api/send", new WalletError("RELAY_REFUSED", "Relayer request failed with status 403")],
  ["no wallet port in this build", new PortError("UNAVAILABLE", "The passkey wallet is not part of this build yet")],
  ["LineClosed from the simulation before the passkey", new PortError("LineClosed", "now_s >= open_until")],
  ["StaleRate from the simulation before the passkey", new PortError("StaleRate", "A payer's price is older than 900 s")],
])("%s sent nothing: the cause shows at once and the same order may sign again", async (_, failure) => {
  const { ports, payOrder, signAndSubmit } = counted();
  signAndSubmit.mockRejectedValueOnce(failure);
  const steps: PayStep[] = [];
  const payment = newPayment();
  const failed = await pay(ports, request(), payment, { onStep: (step) => steps.push(step), alive: () => true }).catch((cause: unknown) => cause);
  expect(failed).toBeInstanceOf(PortError);
  expect(failed).toMatchObject({ code: failure.code, message: failure.message });
  expect(steps).not.toContain("watch");
  expect(isSigned(payment)).toBe(false);
  const done = await pay(ports, request(), payment, live);
  expect(payOrder).toHaveBeenCalledTimes(1);
  expect(signAndSubmit).toHaveBeenCalledTimes(2);
  expect(done.spend.txHash).toBe("spend-order-1");
});

test.each([
  new WalletError("UPSTREAM", "Relayer request timed out"),
  new WalletError("FAILED", "Transaction confirmation timed out"),
  new PortError("NETWORK", "offline"),
  new PortError("BAD_RESPONSE", "no hash"),
  new Error("anything else"),
])("a sign failure that may have landed ($message) is watched for, and the order stays signed", async (failure) => {
  const { ports, signAndSubmit } = counted();
  signAndSubmit.mockRejectedValueOnce(failure);
  let open = true;
  const steps: PayStep[] = [];
  const payment = newPayment();
  const left = expect(pay(ports, request(), payment, { onStep: (step) => steps.push(step), alive: () => open })).rejects.toMatchObject({
    code: "CANCELLED",
  });
  await vi.advanceTimersByTimeAsync(LEDGER_MS);
  expect(steps).toEqual(["order", "sign", "watch"]);
  // Mom leaves: the watch stops, and the order is still one that is never signed again.
  open = false;
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await left;
  expect(isSigned(payment)).toBe(true);
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
});

test("while Gaian's verify says 0, the send is repeated before the poll starts", async () => {
  const { ports, paySend, payStatus } = counted();
  paySend
    .mockResolvedValueOnce({ paymentTxHash: "pay-tx", verify: { status: 0 } })
    .mockResolvedValueOnce({ paymentTxHash: "pay-tx", verify: { status: 0 } });
  const done = pay(ports, request(), newPayment(), live);
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(paySend).toHaveBeenCalledTimes(3);
  expect(payStatus.mock.invocationCallOrder[0]).toBeGreaterThan(paySend.mock.invocationCallOrder[2] ?? 0);
});

test("a verify that stays 0 gets exactly three sends, then the poll decides", async () => {
  const { ports, paySend, payStatus } = counted();
  paySend.mockResolvedValue({ paymentTxHash: "pay-tx", verify: { status: 0 } });
  const payment = newPayment();
  const done = pay(ports, request(), payment, live);
  await vi.advanceTimersByTimeAsync(30_000);
  const result = await done;
  expect(paySend).toHaveBeenCalledTimes(3);
  expect(payStatus).toHaveBeenCalledTimes(1);
  expect(payment.paymentTxHash).toBe("pay-tx");
  expect(result.pay?.outcome).toBe("paid");
});

test("a repeat send that fails after our payment went out keeps the payment and lets the poll decide", async () => {
  const { ports, paySend, payStatus } = counted();
  paySend
    .mockResolvedValueOnce({ paymentTxHash: "pay-tx", verify: { status: 0 } })
    .mockRejectedValueOnce(new PortError("XDR_MISMATCH", "Gaian changed the payment fields"));
  const payment = newPayment();
  const heard: string[] = [];
  const done = pay(ports, request(), payment, { onStep: (step) => heard.push(`${step}:${payment.paymentTxHash}`), alive: () => true });
  await vi.advanceTimersByTimeAsync(10_000);
  // No error reaches the screen, so none of the "nothing reached the merchant" texts can show.
  const result = await done;
  expect(payment.paymentTxHash).toBe("pay-tx");
  // The column beside hears of the payment before the repeat, not only once the poll starts.
  expect(heard).toContain("send:pay-tx");
  expect(paySend).toHaveBeenCalledTimes(2);
  expect(payStatus).toHaveBeenCalledTimes(1);
  expect(result.pay?.outcome).toBe("paid");
});

test("CONFLICT at the send step means the order closed after the spend", async () => {
  const { ports, paySend } = counted();
  paySend.mockRejectedValue(new PortError("CONFLICT", "The order is not open"));
  await expect(pay(ports, request(), newPayment(), live)).rejects.toMatchObject({ code: "ORDER_CLOSED" });
});

test("review is a final answer: the poll stops there", async () => {
  const { ports, payStatus } = counted();
  payStatus.mockResolvedValue(status("review"));
  const done = await pay(ports, request(), newPayment(), live);
  expect(done.pay?.outcome).toBe("review");
  expect(payStatus).toHaveBeenCalledTimes(1);
});

test("the poll rides out two failed reads, then shows a pending receipt after 120 s", async () => {
  const { ports, payStatus } = counted();
  payStatus
    .mockRejectedValueOnce(new PortError("NETWORK", "offline"))
    .mockRejectedValueOnce(new PortError("NETWORK", "offline"))
    .mockResolvedValue(status("pending"));
  const done = pay(ports, request(), newPayment(), live);
  await vi.advanceTimersByTimeAsync(POLL_LIMIT_MS + 5000);
  const result = await done;
  expect(result.pay?.outcome).toBe("pending");
  expect(result.spend.status).toBe("pending");
  expect(payStatus.mock.calls.length).toBeGreaterThan(50);
});

test("three failed reads in a row end the poll with the error", async () => {
  const { ports, payStatus } = counted();
  payStatus.mockRejectedValue(new PortError("NETWORK", "offline"));
  const done = expect(pay(ports, request(), newPayment(), live)).rejects.toThrow("offline");
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  expect(payStatus).toHaveBeenCalledTimes(3);
});
