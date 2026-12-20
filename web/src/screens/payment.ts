// Mom's payment, step by step (server-api.md §7): order, spend, send, then Gaian's status.
// A step that is done stays done, so a retry runs only what is left. An order is signed at most
// once: after a signature that failed in a way that may have landed, the web only watches for
// the spend until that signature has expired. If it never lands, the order is dead and a new
// quote starts over, so there is never a second spend for one order_ref.
import type { PayOrderResponse, PayStatusResponse } from "@standby/api";
import { PortError, type PortErrorCode, type Ports, SIGNATURE_LEDGERS, type Spend } from "../ports.ts";

export const POLL_MS = 2000;
/** How long the screen waits for Gaian before it shows the receipt as still working. */
export const POLL_LIMIT_MS = 120_000;
/** Reads in a row that may fail before a wait gives up. */
const MISSES = 3;
/** `/api/pay/send` answers again while Gaian's verify still says 0; a repeat is safe (§7 step 5). */
const SEND_TRIES = 3;
/** getEvents can lag the latest ledger: the watch waits this much past a signature's expiry. */
const LAG_LEDGERS = 12;
const FINAL: readonly PayStatusResponse["outcome"][] = ["paid", "refunded", "review"];
/**
 * Sign failures that prove the spend can never land (docs/modules/web.md has the table): the
 * prompt was closed, there is no wallet or no wallet port, the simulation before the passkey
 * refused the call (line.md §6), or /api/send refused it with 403 and forwarded nothing. Any other
 * failure may have landed.
 */
const NEVER_SENT: ReadonlySet<unknown> = new Set<PortErrorCode>([
  "CANCELLED",
  "NO_WALLET",
  "UNAVAILABLE",
  "RELAY_REFUSED",
  "NotFound",
  "LineClosed",
  "OverLimit",
  "InsufficientLine",
  "StaleRate",
  "UnknownCurrency",
]);

/** What has happened so far; the screen keeps one per quote and lists it as it fills. */
export type Payment = {
  order: PayOrderResponse | null;
  /**
   * Set just before the passkey is asked for the spend: the last ledger at which that spend can
   * still show up. From then on this order is never signed again; any NEVER_SENT code clears it.
   */
  watchUntil: number | null;
  /** The spend never showed up by `watchUntil`: nothing moved, and only a new quote goes on. */
  lost: boolean;
  spendTxHash: string | null;
  paymentTxHash: string | null;
  status: PayStatusResponse | null;
};

export const newPayment = (): Payment => ({
  order: null,
  watchUntil: null,
  lost: false,
  spendTxHash: null,
  paymentTxHash: null,
  status: null,
});

export type PayStep = "order" | "sign" | "watch" | "send" | "poll";

/** The passkey was asked for this order's spend, so money may be moving: no new quote from here. */
export const isSigned = (payment: Payment): boolean => payment.watchUntil !== null && !payment.lost;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function spendOf(ports: Ports, lineId: number, orderId: string): Promise<Spend | null> {
  return (await ports.spends(lineId)).find((spend) => spend.orderRef === orderId) ?? null;
}

/** Looks for the spend of `orderId` until it shows up or `payment.watchUntil` has passed. */
async function watch(ports: Ports, lineId: number, orderId: string, payment: Payment, alive: () => boolean): Promise<string> {
  let misses = 0;
  while (alive()) {
    try {
      // The ledger first: a spend that landed by then is in the events read after it.
      const ledger = (await ports.health()).latestLedger;
      const landed = await spendOf(ports, lineId, orderId);
      if (landed) return landed.txHash;
      if (ledger > (payment.watchUntil ?? Number.POSITIVE_INFINITY)) {
        payment.lost = true;
        throw new PortError("SPEND_LOST", `No spend for order ${orderId} by ledger ${ledger}`);
      }
      misses = 0;
    } catch (cause) {
      misses += 1;
      if (payment.lost || misses >= MISSES) throw cause;
    }
    await sleep(POLL_MS);
  }
  throw new PortError("CANCELLED", "Mom left the payment");
}

/**
 * Runs what is left of `payment`, filling it in place. `onStep` hears each step as it starts and
 * after each change; `alive` false stops the waits. Resolves with the on-chain spend and Gaian's
 * last word: `paid`, `refunded` or `review`, or still `pending` when the poll ran out of time.
 */
export async function pay(
  ports: Ports,
  request: { lineId: number; quoteId: string; fail: boolean },
  payment: Payment,
  { onStep, alive }: { onStep: (step: PayStep) => void; alive: () => boolean },
): Promise<{ spend: Spend; pay: PayStatusResponse | null }> {
  const { lineId, quoteId, fail } = request;
  if (payment.lost) throw new PortError("SPEND_LOST", "This order's spend never landed; get a new quote");
  if (payment.order === null) {
    onStep("order");
    payment.order = await ports.payOrder(fail ? { quoteId, simulate: "fail" } : { quoteId });
  }
  const { orderId, amountStroops, paymentXdr } = payment.order;

  if (payment.spendTxHash === null && payment.watchUntil === null) {
    onStep("sign");
    payment.watchUntil = (await ports.health()).latestLedger + SIGNATURE_LEDGERS + LAG_LEDGERS;
    try {
      payment.spendTxHash = (await ports.wallet.signAndSubmit({ fn: "spend", lineId, amount: amountStroops, orderRef: orderId })).txHash;
    } catch (cause) {
      // The code is read off any error, so a WalletError counts as well as a PortError. A spend
      // that can never land frees the order; anything else, a relay timeout say, is watched for.
      const code = cause instanceof Error && "code" in cause ? cause.code : null;
      if (NEVER_SENT.has(code)) {
        payment.watchUntil = null;
        throw cause instanceof PortError ? cause : new PortError(code as PortErrorCode, (cause as Error).message);
      }
    }
  }
  if (payment.spendTxHash === null) {
    onStep("watch");
    payment.spendTxHash = await watch(ports, lineId, orderId, payment, alive);
  }
  const spendTxHash = payment.spendTxHash;

  if (payment.paymentTxHash === null) {
    onStep("send");
    const send = async () => {
      try {
        return await ports.paySend({ orderId, spendTxHash, paymentXdr });
      } catch (cause) {
        // Here CONFLICT means Gaian's order is no longer open after the spend: nothing was signed.
        if (cause instanceof PortError && cause.code === "CONFLICT") throw new PortError("ORDER_CLOSED", cause.message);
        throw cause;
      }
    };
    let sent = await send();
    // A send that answers has our payment in a ledger: keep it before anything else can fail.
    payment.paymentTxHash = sent.paymentTxHash;
    onStep("send");
    for (let tries = 1; sent.verify.status === 0 && tries < SEND_TRIES && alive(); tries += 1) {
      await sleep(POLL_MS);
      // A repeat only asks Gaian's verify again, so one that fails ends the repeats: the poll decides.
      try {
        sent = await send();
      } catch {
        break;
      }
    }
  }

  onStep("poll");
  const until = Date.now() + POLL_LIMIT_MS;
  let misses = 0;
  while (alive() && Date.now() < until && !FINAL.includes(payment.status?.outcome ?? "pending")) {
    if (payment.status !== null || misses > 0) await sleep(POLL_MS);
    try {
      payment.status = await ports.payStatus(orderId, paymentXdr);
      misses = 0;
      onStep("poll");
    } catch (cause) {
      misses += 1;
      if (misses >= MISSES) throw cause;
    }
  }
  const spend = await spendOf(ports, lineId, orderId);
  if (spend === null) throw new PortError("BAD_RESPONSE", `No spend on line ${lineId} for order ${orderId}`);
  return { spend, pay: payment.status };
}
