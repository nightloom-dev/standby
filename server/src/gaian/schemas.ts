// Shapes of Gaian's answers. Field names come from the v2 documentation and are not yet checked
// against live sandbox answers, so only the fields the payout flow cannot work without are required.
import { z } from "zod";

const text = z.string().nullish();

// Decimals may arrive as strings or as JSON numbers (unverified); callers get a string either way,
// digits with an optional fraction. Exponent form (a JSON number below 1e-6 prints as one), a sign,
// spaces and "" are parse errors: money is never read from a string that could mean two things.
const decimal = z
  .union([z.string(), z.number()])
  .transform(String)
  .pipe(z.string().regex(/^\d+(\.\d+)?$/, "expected a plain decimal: digits, optionally a dot and digits"));

// ISO 8601 string, Unix seconds or Unix milliseconds (unverified) → epoch milliseconds.
const instant = z
  .union([z.string(), z.number()])
  .transform((value) => (typeof value === "string" ? Date.parse(value) : value < 1e12 ? value * 1000 : value))
  .pipe(z.number());

/** Order status codes of GET /api/v2/orders/{id} and their documented labels. */
export const ORDER_STATUS = {
  0: "pending",
  1: "awaiting_deposit",
  2: "payment_received",
  3: "queued",
  4: "processing",
  10: "completed",
  20: "failed",
  21: "cancelled",
  22: "expired",
  99: "unknown",
} as const;

export type OrderStatus = keyof typeof ORDER_STATUS;

const isOrderStatus = (code: number): code is OrderStatus => code in ORDER_STATUS;

/** Gaian will not move the order again: completed, failed, cancelled or expired. */
export const isTerminal = (status: OrderStatus): boolean => [10, 20, 21, 22].includes(status);

export const userSchema = z.object({ userId: z.string() });

export const kycSchema = z.object({ kycStatus: text });

export const marketsSchema = z.object({ markets: z.record(z.string(), z.object({ status: z.string() })) });

export const parsedQrSchema = z.object({
  isValid: z.boolean(),
  country: text,
  qrProvider: text,
  bankBin: text,
  accountNumber: text,
  amount: decimal.nullish(),
  currency: text,
  beneficiaryName: text,
  bankName: text,
});

export const quoteSchema = z.object({
  quoteId: z.string(),
  fiatAmount: decimal,
  fiatCurrency: z.string(),
  settlementAmount: decimal,
  exchangeRate: decimal,
  protocolFeeUsd: decimal,
  minimumFeeUsd: decimal,
  tenantFeeUsd: decimal.nullish(),
  settlementBaseUsd: decimal.nullish(),
  expiresAt: instant,
});

// One shape for Place Order and Order Status: which payment fields the status call repeats is unverified.
export const orderSchema = z.object({
  orderId: z.string(),
  // A code outside the documented table becomes 99, Gaian's own "unknown".
  status: z.number().transform((code) => (isOrderStatus(code) ? code : 99)),
  statusLabel: text,
  depositAddress: text,
  encodedTransaction: text,
  memo: text,
  tokenAddress: text,
  settlementAmount: decimal.nullish(),
  settlementAmountBaseUnits: decimal.nullish(),
  expiresAt: instant.nullish(),
});

export const verificationSchema = z.object({ status: z.literal([0, 1, 2]), reasonCode: text });

// The fields of a rate entry and of the limits object are not in our reference: passed through as sent.
export const ratesSchema = z.object({ rates: z.array(z.record(z.string(), z.unknown())) });

export const limitsSchema = z.record(z.string(), z.unknown());

export type User = z.infer<typeof userSchema>;
export type KycResult = z.infer<typeof kycSchema>;
export type Markets = z.infer<typeof marketsSchema>["markets"];
export type ParsedQr = z.infer<typeof parsedQrSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type Order = z.infer<typeof orderSchema>;
export type Verification = z.infer<typeof verificationSchema>;
export type Rate = z.infer<typeof ratesSchema>["rates"][number];
export type Limits = z.infer<typeof limitsSchema>;
