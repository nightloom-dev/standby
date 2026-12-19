// Mom's payment, step by step (server-api.md §7): order, spend, send, then Gaian's status.
// A step that is done stays done, so a retry after a failure runs only what is left and never
// asks the passkey for a second spend on the same order.
import type { PayOrderResponse, PayStatusResponse } from "@standby/api";
import { PortError, type Ports, type Spend } from "../ports.ts";

export const POLL_MS = 2000;
/** How long the screen waits for Gaian before it shows the receipt as still working. */
export const POLL_LIMIT_MS = 120_000;
/** Status reads in a row that may fail before the poll gives up. */
const POLL_MISSES = 3;

/** What has happened so far; the screen keeps one per quote and lists it as it fills. */
export type Payment = {
  order: PayOrderResponse | null;
  /** Set once a spend was asked for, so a retry looks for it on-chain before asking again. */
  signTried: boolean;
  spendTxHash: string | null;
  paymentTxHash: string | null;
  status: PayStatusResponse | null;
};

export const newPayment = (): Payment => ({ order: null, signTried: false, spendTxHash: null, paymentTxHash: null, status: null });

export type PayStep = "order" | "sign" | "send" | "poll";

async function spendOf(ports: Ports, lineId: number, orderId: string): Promise<Spend | null> {
  return (await ports.spends(lineId)).find((spend) => spend.orderRef === orderId) ?? null;
}

/**
 * Runs what is left of `payment`, filling it in place. `onStep` hears each step as it starts and
 * after each change; `alive` false stops the poll. Resolves with the on-chain spend and Gaian's
 * last word: still `pending` when the poll ran out of time.
 */
export async function pay(
  ports: Ports,
  request: { lineId: number; quoteId: string; fail: boolean },
  payment: Payment,
  { onStep, alive }: { onStep: (step: PayStep) => void; alive: () => boolean },
): Promise<{ spend: Spend; pay: PayStatusResponse | null }> {
  const { lineId, quoteId, fail } = request;
  if (payment.order === null) {
    onStep("order");
    payment.order = await ports.payOrder(fail ? { quoteId, simulate: "fail" } : { quoteId });
  }
  const { orderId, amountStroops } = payment.order;
  if (payment.spendTxHash === null) {
    onStep("sign");
    // A signature that failed on the way back may still have landed.
    const landed = payment.signTried ? await spendOf(ports, lineId, orderId) : null;
    payment.signTried = true;
    payment.spendTxHash =
      landed?.txHash ?? (await ports.wallet.signAndSubmit({ fn: "spend", lineId, amount: amountStroops, orderRef: orderId })).txHash;
  }
  if (payment.paymentTxHash === null) {
    onStep("send");
    payment.paymentTxHash = (await ports.paySend({ orderId, spendTxHash: payment.spendTxHash })).paymentTxHash;
  }
  onStep("poll");
  const until = Date.now() + POLL_LIMIT_MS;
  let misses = 0;
  while (alive() && Date.now() < until && payment.status?.outcome !== "paid" && payment.status?.outcome !== "refunded") {
    if (payment.status !== null || misses > 0) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    try {
      payment.status = await ports.payStatus(orderId);
      misses = 0;
      onStep("poll");
    } catch (cause) {
      misses += 1;
      if (misses >= POLL_MISSES) throw cause;
    }
  }
  const spend = await spendOf(ports, lineId, orderId);
  if (spend === null) throw new PortError("BAD_RESPONSE", `No spend on line ${lineId} for order ${orderId}`);
  return { spend, pay: payment.status };
}
