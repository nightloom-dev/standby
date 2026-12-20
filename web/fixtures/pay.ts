// The fixture server's pay flow (server-api.md §7): a Gaian quote with the line's preview, an
// order, the payment after the spend, and an order status that turns final on the second poll,
// as the real server decides on the poll that sees a terminal Gaian status. A sandbox failure
// comes after our payment went out, so Standby advances the refund; recorded spend #2 shows a
// refund before payment. A payment of exactly REVIEW_FIAT is cancelled by Gaian after ours landed:
// the spend stays held and the status is `review` (the contract's `simulate` only takes "fail").
import type { PayOrderRequest, PayOrderResponse, PayQuoteRequest, PayQuoteResponse, PaySendRequest, PaySendResponse, PayStatusResponse } from "@standby/api";
import { parseUnits } from "../src/amounts/index.ts";
import { PortError } from "../src/ports.ts";
import { type Chain, preview, randomHex, settle } from "./chain.ts";
import { payStatus as recorded } from "./family.ts";

export const PHP_PER_USDC = "58.42";
/** A made-up QR Ph merchant code (EMVCo TLV, CRC included). The preview offers it to paste. */
export const SAMPLE_QR =
  "00020101021128490011ph.ppmi.p2m0111SANTPHM2XXX03157771480000000175204591253036085802PH5915SANTOS PHARMACY6014GENERAL SANTOS63045803";

/** The fiat amount whose order Gaian cancels after our payment landed: it ends on "Needs review". */
export const REVIEW_FIAT = "404";
const PROTOCOL_FEE = "0.05";
const MINIMUM_FEE = "0.10";
const QUOTE_MS = 120_000;

type Order = { quote: PayQuoteResponse; lineId: number; fail: boolean; review: boolean; polls: number; paymentTxHash: string | null; settleTxHash: string | null };

/** Stroops as a Gaian decimal with four places: "25.7262". */
function decimal(stroops: bigint): string {
  const text = (stroops / 1000n).toString().padStart(5, "0");
  return `${text.slice(0, -4)}.${text.slice(-4)}`;
}

export function createPay(chain: Chain) {
  const quotes = new Map<string, { quote: PayQuoteResponse; lineId: number }>();
  const orders = new Map<string, Order>();
  const orderOf = (orderId: string): Order => {
    const order = orders.get(orderId);
    if (!order) throw new PortError("NOT_FOUND", `No order ${orderId}`);
    return order;
  };
  const spendOf = (orderId: string) => chain.spends.find((spend) => spend.orderRef === orderId) ?? null;

  return {
    payQuote({ lineId, qrString, fiatAmount }: PayQuoteRequest): PayQuoteResponse {
      if (!qrString.startsWith("000201") || !qrString.includes("5802PH")) throw new PortError("QR_INVALID", "Not a QR Ph code");
      const fiat = parseUnits(fiatAmount, 7) ?? 0n;
      const rate = parseUnits(PHP_PER_USDC, 7) ?? 1n;
      // Rounded up to Gaian's four places, fee included.
      const raw = (fiat * 10_000_000n) / rate + (parseUnits(PROTOCOL_FEE, 7) ?? 0n);
      const amount = ((raw + 999n) / 1000n) * 1000n;
      const quote: PayQuoteResponse = {
        quoteId: crypto.randomUUID(),
        expiresAtMs: Date.now() + QUOTE_MS,
        country: "PH",
        fiatCurrency: "PHP",
        fiatAmount,
        beneficiaryName: "Santos Pharmacy",
        exchangeRate: PHP_PER_USDC,
        protocolFeeUsd: PROTOCOL_FEE,
        minimumFeeUsd: MINIMUM_FEE,
        settlementAmount: decimal(amount),
        amountStroops: amount.toString(),
        shares: preview(chain, lineId, amount, Date.now()),
      };
      quotes.set(quote.quoteId, { quote, lineId });
      return quote;
    },

    payOrder({ quoteId, simulate }: PayOrderRequest): PayOrderResponse {
      const known = quotes.get(quoteId);
      if (!known || known.quote.expiresAtMs < Date.now()) throw new PortError("NOT_FOUND", `No live quote ${quoteId}`);
      const orderId = crypto.randomUUID();
      orders.set(orderId, { ...known, fail: simulate === "fail", review: known.quote.fiatAmount === REVIEW_FIAT, polls: 0, paymentTxHash: null, settleTxHash: null });
      return { orderId, settlementAmount: known.quote.settlementAmount, amountStroops: known.quote.amountStroops, paymentXdr: `xdr-${orderId}` };
    },

    paySend({ orderId, spendTxHash, paymentXdr }: PaySendRequest): PaySendResponse {
      const order = orderOf(orderId);
      if (paymentXdr !== `xdr-${orderId}`) throw new PortError("XDR_MISMATCH", "Not this order's payment XDR");
      if (spendOf(orderId)?.txHash !== spendTxHash) throw new PortError("SPEND_MISMATCH", "No such spend for this order");
      order.paymentTxHash ??= randomHex();
      return { paymentTxHash: order.paymentTxHash, verify: { status: 1 } };
    },

    payStatus(orderId: string): PayStatusResponse {
      const done = recorded[orderId];
      if (done) return done;
      const order = orderOf(orderId);
      const spend = spendOf(orderId);
      order.polls += 1;
      const base = { spendId: spend?.spendId ?? null, paymentTxHash: order.paymentTxHash };
      if (spend === null || order.paymentTxHash === null || order.polls < 2) {
        return { ...base, status: 4, statusLabel: "processing", outcome: "pending", settleTxHash: null };
      }
      // Cancelled after our payment landed: nothing is settled, a person decides (server-api.md §4a).
      if (order.review) return { ...base, status: 30, statusLabel: "cancelled", outcome: "review", settleTxHash: null };
      // Gaian failed the payout after our payment went out and keeps the USDC (Day-1 check 1c):
      // the server advances the refund with settle(paid = false).
      if (order.settleTxHash === null) {
        settle(chain, spend.spendId, !order.fail);
        order.settleTxHash = randomHex();
      }
      return order.fail
        ? { ...base, status: 20, statusLabel: "failed", outcome: "refunded", settleTxHash: order.settleTxHash }
        : { ...base, status: 10, statusLabel: "completed", outcome: "paid", settleTxHash: order.settleTxHash };
    },
  };
}
