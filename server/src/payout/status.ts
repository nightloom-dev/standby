// GET /api/pay/:orderId, server-api.md §7 step 6: Gaian's status, the spend on-chain, and the
// settle or refund that the order's state asks for. Nothing is remembered between two polls.
import type { PayStatusResponse } from "../../../packages/api/src/index.ts";
import { ORDER_STATUS, type Order } from "../gaian/index.ts";
import type { SpendStatus } from "./chain.ts";
import type { Flow } from "./deps.ts";
import { orNotFound, orUpstream, PayoutError } from "./errors.ts";
import { checkPaymentXdr } from "./xdr.ts";

// How far the ledger's close time may run ahead of our clock: a transaction is dead only this
// long after its maxTime.
const LANDING_MARGIN_MS = 60_000;

type OrderView = Pick<Order, "status" | "statusLabel">;

/** Gaian's label of the order's status as sent, else the documented label of its code. */
export const orderLabel = (order: OrderView): string => order.statusLabel ?? ORDER_STATUS[order.status];

// The documented codes and labels (gaian.md). The sample order shows code 0 with the label
// awaiting_deposit while the table gives that label code 1, so both open codes take both labels.
const STATES = [
  { state: "open", codes: [0, 1], labels: ["pending", "awaiting_deposit"] },
  { state: "completed", codes: [10], labels: ["completed"] },
  { state: "closed", codes: [20, 21, 22], labels: ["failed", "cancelled", "expired"] },
] as const;

export type OrderState = (typeof STATES)[number]["state"] | "other";

/**
 * Where the order stands, when its code and its label agree: "open" (Gaian waits for the deposit),
 * "completed", or "closed" (failed, cancelled or expired). Anything else, a code and a label that
 * disagree included, is "other": nothing is signed or settled on it.
 */
export function orderState(order: OrderView): OrderState {
  const label = orderLabel(order);
  const known = STATES.find(({ codes, labels }) => (codes as readonly number[]).includes(order.status) && (labels as readonly string[]).includes(label));
  return known?.state ?? "other";
}

const OUTCOME = { Pending: "pending", Paid: "paid", Refunded: "refunded" } as const;

/** `paymentXdr`: the XDR of /api/pay/order, as the `xdr` query parameter; the line screen polls without it. */
export async function payStatus(flow: Flow, orderId: string, paymentXdr?: string): Promise<PayStatusResponse> {
  const { gaian, chain, payments, sign, terms, nowMs } = flow;
  const order = await gaian.order(orderId).catch(orNotFound("order"));
  const state = orderState(order);
  // An XDR not sealed by /api/pay/order for this order counts as no XDR.
  const xdr = paymentXdr === undefined ? undefined : (sign.unseal(orderId, paymentXdr) ?? undefined);

  // Our payment is Gaian's transaction, so its hash follows from the XDR. It is reported once it
  // succeeded on-chain. Without an XDR that passes the checks the server cannot tell whether a
  // payment landed or can still land: nothing is settled as paid and nothing is refunded.
  const checked = checkPaymentXdr(xdr, order, terms, nowMs);
  const payment = checked.ok ? checked.payment : null;
  const onChain = payment && (await payments.status(payment.hash).catch(orUpstream("Stellar RPC getTransaction")));
  const paymentTxHash = payment && onChain === "SUCCESS" ? payment.hash : null;
  // Not in a ledger and past its time bounds: it never will be.
  const cannotLand = payment !== null && paymentTxHash === null && nowMs > payment.expiresAtS * 1000 + LANDING_MARGIN_MS;
  const answer = { status: order.status, statusLabel: orderLabel(order), paymentTxHash };

  // 1. The spend, by the order_ref of its `spent` event.
  const spendId = await chain.spendByOrderRef(orderId).catch(orUpstream("Finding the spend"));
  if (spendId === null) return { ...answer, outcome: "pending", spendId: null, settleTxHash: null };
  const read = async (): Promise<SpendStatus> => {
    const status = await chain.spendStatus(spendId).catch(orUpstream("Reading the spend"));
    if (status === null) throw new PayoutError("UPSTREAM", `The line contract emitted spend ${spendId} but does not return it`);
    return status;
  };
  let spend = await read();
  let settleTxHash: string | null = null;

  if (spend === "Pending") {
    // Gaian failed the payout after our payment landed and keeps the USDC (Day-1 check 1c), so
    // the refund is advanced: settle(false) pays each share back from the settlement account.
    const payoutFailed = paymentTxHash !== null && order.status === 20 && orderLabel(order) === "failed";
    // Gaian cancelled or expired the order after money left the settlement account, or we can no
    // longer tell whether it did: a refund could pay twice. A person decides.
    if (state === "closed" && (paymentTxHash || !payment) && !payoutFailed) return { ...answer, outcome: "review", spendId, settleTxHash: null };
    // 2–4. Paid once our payment landed and Gaian completed; refunded once Gaian closed the order
    // and our payment cannot land any more, or the payout failed. Anything else waits.
    const paid = state === "completed" && paymentTxHash ? true : state === "closed" && (cannotLand || payoutFailed) ? false : null;
    if (paid === null) {
      if (state === "completed") console.warn(`payout: Gaian completed order ${orderId}, but its payment is in no ledger; spend ${spendId} stays Pending`);
      return { ...answer, outcome: "pending", spendId, settleTxHash: null };
    }
    const settled = await chain.settle(spendId, paid).catch(orUpstream("line.settle"));
    if (settled.ok) {
      spend = paid ? "Paid" : "Refunded";
      settleTxHash = settled.txHash;
    } else if (settled.error === "AlreadySettled") {
      // 5. A parallel poll was first. That is success; what it settled as is read from the chain.
      spend = await read();
    } else {
      throw new PayoutError("UPSTREAM", `line.settle answered ${settled.error} for spend ${spendId}`);
    }
  }
  if (spend !== "Pending") settleTxHash ??= await chain.settleTxHash(spendId).catch(orUpstream("Finding the settle transaction"));
  return { ...answer, outcome: OUTCOME[spend], spendId, settleTxHash };
}
