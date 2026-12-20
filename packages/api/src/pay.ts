// GET /api/rate and the pay flow /api/pay/* (server-api.md §7).
import { z } from "zod";
import { decimalSchema, idSchema, stroopsSchema, timeMsSchema, txHashSchema } from "./conventions.ts";

/** Query of GET /api/rate: the two-letter code of a Gaian market, upper case ("PH"). */
export const rateQuerySchema = z.object({ country: z.string().regex(/^[A-Z]{2}$/) });
export type RateQuery = z.infer<typeof rateQuerySchema>;

export const rateResponseSchema = z.object({
  country: z.string(),
  fiatCurrency: z.string(),
  // Fiat units per 1 USDC.
  exchangeRate: decimalSchema,
});
export type RateResponse = z.infer<typeof rateResponseSchema>;

/** JSON form of the contract's `Share` (line.md §2). */
export const shareSchema = z.object({
  payer: z.string(),
  amount: stroopsSchema,
  fair: stroopsSchema,
});
export type Share = z.infer<typeof shareSchema>;

export const payQuoteRequestSchema = z.object({
  lineId: idSchema,
  qrString: z.string().min(1),
  fiatAmount: decimalSchema,
});
export type PayQuoteRequest = z.infer<typeof payQuoteRequestSchema>;

export const payQuoteResponseSchema = z.object({
  quoteId: z.string(),
  // The end of the quote's 120 s life.
  expiresAtMs: timeMsSchema,
  country: z.string(),
  fiatCurrency: z.string(),
  fiatAmount: decimalSchema,
  beneficiaryName: z.string().nullable(),
  exchangeRate: decimalSchema,
  protocolFeeUsd: decimalSchema,
  minimumFeeUsd: decimalSchema,
  settlementAmount: decimalSchema,
  // settlementAmount × 10^7, exact: the `amount` of `line.spend`.
  amountStroops: stroopsSchema,
  // The result of simulating `line.preview(lineId, amountStroops)`.
  shares: z.array(shareSchema),
});
export type PayQuoteResponse = z.infer<typeof payQuoteResponseSchema>;

export const payOrderRequestSchema = z.object({
  quoteId: z.string().min(1),
  // "fail" makes the server ask Gaian's sandbox for a failed order (AC-10).
  simulate: z.literal("fail").optional(),
});
export type PayOrderRequest = z.infer<typeof payOrderRequestSchema>;

export const payOrderResponseSchema = z.object({
  // Also the `order_ref` of `line.spend`.
  orderId: z.string(),
  settlementAmount: decimalSchema,
  amountStroops: stroopsSchema,
  // Gaian's payment transaction, base64 XDR. Gaian sends it only when the order is placed, so the
  // web carries it to /api/pay/send and the status poll; the server checks it again each time.
  paymentXdr: z.string().min(1),
});
export type PayOrderResponse = z.infer<typeof payOrderResponseSchema>;

export const paySendRequestSchema = z.object({
  orderId: z.string().min(1),
  spendTxHash: txHashSchema,
  // `paymentXdr` of the order's PayOrderResponse.
  paymentXdr: z.string().min(1),
});
export type PaySendRequest = z.infer<typeof paySendRequestSchema>;

export const paySendResponseSchema = z.object({
  paymentTxHash: txHashSchema,
  // Gaian's `verify` status; 1 means accepted (AC-08).
  verify: z.object({ status: z.number().int() }),
});
export type PaySendResponse = z.infer<typeof paySendResponseSchema>;

/** Query of GET /api/pay/:orderId: `xdr` is `paymentXdr` of the order, URL-encoded; without it nothing is settled. */
export const payStatusQuerySchema = z.object({ xdr: z.string().min(1).optional() });
export type PayStatusQuery = z.infer<typeof payStatusQuerySchema>;

/** Answer of GET /api/pay/:orderId. */
export const payStatusResponseSchema = z.object({
  // Gaian's order status: 10, "completed".
  status: z.number().int(),
  statusLabel: z.string(),
  // The spend on-chain; "pending" with a null `spendId` while no spend exists for the order.
  // "review": our payment is in a ledger but Gaian closed the order; nothing is refunded automatically.
  outcome: z.enum(["pending", "paid", "refunded", "review"]),
  spendId: idSchema.nullable(),
  paymentTxHash: txHashSchema.nullable(),
  settleTxHash: txHashSchema.nullable(),
});
export type PayStatusResponse = z.infer<typeof payStatusResponseSchema>;
