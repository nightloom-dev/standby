// POST /api/pay/send, server-api.md §7 step 5: the order, the XDR checks, the spend checks, then
// sign and submit, then Gaian's verify. The key is used only after every check passed (INV-9).
import type { PaySendRequest, PaySendResponse } from "../../../packages/api/src/index.ts";
import type { Flow, GaianPort } from "./deps.ts";
import { orNotFound, orUpstream, PayoutError } from "./errors.ts";
import { checkSpend } from "./spend.ts";
import { orderLabel, orderState } from "./status.ts";
import { checkPaymentXdr } from "./xdr.ts";

/** 5. Gaian checks the deposit. Status 0 means "not seen yet": the web repeats the request. */
async function verify(gaian: GaianPort, orderId: string, hash: string): Promise<PaySendResponse> {
  const { status } = await gaian.verifyOrder(orderId, hash);
  return { paymentTxHash: hash, verify: { status } };
}

export async function paySend(flow: Flow, { orderId, spendTxHash, paymentXdr }: PaySendRequest): Promise<PaySendResponse> {
  const { gaian, chain, payments, sign, terms, nowMs } = flow;

  // 1. The order, from Gaian again: the server kept nothing.
  const order = await gaian.order(orderId).catch(orNotFound("order"));

  // 2. The XDR the web carried back is the one /api/pay/order sealed for this order, and exactly its payment.
  const xdr = sign.unseal(orderId, paymentXdr);
  if (xdr === null) throw new PayoutError("XDR_MISMATCH", "paymentXdr is not the one /api/pay/order gave for this order");
  const checked = checkPaymentXdr(xdr, order, terms, nowMs);
  if (!checked.ok) throw new PayoutError("XDR_MISMATCH", checked.reason);
  const { payment } = checked;

  // A repeat. The transaction has a fixed hash: if it is in a ledger, an earlier request paid,
  // whatever the spend has become since (settled, say). Nothing is signed; Gaian verifies it.
  const onChain = await payments.status(payment.hash).catch(orUpstream("Stellar RPC getTransaction"));
  if (onChain === "SUCCESS") return verify(gaian, orderId, payment.hash);

  // 3. The spend on-chain is this order's spend, of the payment's amount, still pending, and the one step 6 settles.
  const spend = await checkSpend(chain, terms, spendTxHash, orderId, payment.amount).catch(orUpstream("Reading the spend"));
  if (!spend.ok) {
    // The web shows only the code: without this line the deployment's log cannot tell the checks apart.
    console.warn(`payout: order ${orderId}, spend ${spendTxHash} refused: ${spend.reason}`);
    throw new PayoutError("SPEND_MISMATCH", spend.reason);
  }

  // 4. Sign and submit, only for an order Gaian still waits on and a transaction that can still land.
  if (onChain === "FAILED") throw new PayoutError("UPSTREAM", "The payment transaction failed on-chain and cannot land again");
  if (orderState(order) !== "open") {
    throw new PayoutError("CONFLICT", `The Gaian order is ${order.status} ${orderLabel(order)}, not waiting for a deposit: nothing is signed`);
  }
  if (payment.expiresAtS * 1000 <= nowMs) throw new PayoutError("XDR_MISMATCH", "Gaian's transaction has expired: nothing is signed");
  const result = await payments.submit(sign(payment, terms.settlement), payment.hash).catch(orUpstream("Submitting the payment"));
  if (result !== "SUCCESS") throw new PayoutError("UPSTREAM", "The payment transaction failed on-chain and cannot land again");
  return verify(gaian, orderId, payment.hash);
}
