// The spend checks of server-api.md §7 step 5.2: the spend on-chain must be the one this Gaian
// order asks for, before anything is signed. Integer math on stroops only.
import type { Order } from "../gaian/index.ts";
import type { ChainPort } from "./chain.ts";
import { toStroops } from "./stroops.ts";
import { wait } from "./submit.ts";

/** Public ids of deployments/testnet.json: whose events count. */
export type SpendTerms = { line: string; usdcSac: string; settlement: string };

export type SpendCheck = { ok: true; spendId: number } | { ok: false; reason: string };

// The web sends right after the relay answers, and the RPC the server reads may be a ledger or two
// behind the one the relay saw: a transaction it does not know yet is read again before it counts.
const SPEND_READS = 6;
const SPEND_READ_MS = 1_000;

const fail = (reason: string): SpendCheck => ({ ok: false, reason });
const sum = (amounts: bigint[]): bigint => amounts.reduce((total, amount) => total + amount, 0n);

/**
 * In this order: the transaction succeeded; it holds exactly one `spent` event of the `line`
 * contract with `order_ref` = the order id; the shares add up to the order's `settlementAmount`;
 * the USDC transfers into the settlement account add up to the same; it is the first spend with
 * this `order_ref` (the one step 6 settles); the spend is `Pending`.
 * Events of any other contract are ignored, so a look-alike contract proves nothing.
 * Rejects only when the chain port rejects.
 */
export async function checkSpend(
  chain: Pick<ChainPort, "transactionEvents" | "spendByOrderRef" | "spendStatus">,
  terms: SpendTerms,
  spendTxHash: string,
  order: Pick<Order, "orderId" | "settlementAmount">,
): Promise<SpendCheck> {
  const expected = order.settlementAmount ? toStroops(order.settlementAmount) : null;
  if (expected === null || expected <= 0n) return fail("the order's settlementAmount is not a positive amount in whole stroops");

  let transaction = await chain.transactionEvents(spendTxHash);
  for (let reads = 1; transaction.status === "NOT_FOUND" && reads < SPEND_READS; reads++) {
    await wait(SPEND_READ_MS);
    transaction = await chain.transactionEvents(spendTxHash);
  }
  if (transaction.status !== "SUCCESS") return fail(`the spend transaction is ${transaction.status}, not SUCCESS`);

  const [spent, ...others] = transaction.spent.filter(
    (event) => event.contractId === terms.line && event.orderRef === order.orderId,
  );
  if (!spent || others.length > 0) return fail("the transaction does not hold exactly one spent event of the line contract for this order");
  if (sum(spent.shares.map((share) => share.amount)) !== expected) return fail("the shares do not add up to the order's settlementAmount");

  const arrived = transaction.transfers.filter((transfer) => transfer.contractId === terms.usdcSac && transfer.to === terms.settlement);
  if (sum(arrived.map((transfer) => transfer.amount)) !== expected) {
    return fail("the USDC transfers into the settlement account do not add up to the order's settlementAmount");
  }

  // The contract traps a repeated order_ref (ADR-0004). Kept as a defence: the status route settles
  // the first spend of the order, so a payment for any other would leave that one unsettled.
  if ((await chain.spendByOrderRef(order.orderId)) !== spent.spendId) {
    return fail("an earlier spend carries this order_ref: the status route would settle that one, not this");
  }

  const status = await chain.spendStatus(spent.spendId);
  if (status !== "Pending") return fail(`the spend is ${status ?? "unknown to the contract"}, not Pending`);
  return { ok: true, spendId: spent.spendId };
}
