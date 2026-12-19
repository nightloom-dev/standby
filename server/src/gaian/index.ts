// Gaian v2 payments API client, sandbox only (INV-1). The module's only entry; see docs/modules/gaian.md.
import { createSend, GaianError, type GaianOptions } from "./request.ts";
import {
  kycSchema,
  limitsSchema,
  marketsSchema,
  orderSchema,
  parsedQrSchema,
  quoteSchema,
  ratesSchema,
  userSchema,
  verificationSchema,
  type KycResult,
  type Limits,
  type Markets,
  type Order,
  type ParsedQr,
  type Quote,
  type Rate,
  type User,
  type Verification,
} from "./schemas.ts";

export { GAIAN_BASE_URL, GaianError, type GaianOptions } from "./request.ts";
export { isTerminal, ORDER_STATUS, type OrderStatus } from "./schemas.ts";
export type { KycResult, Limits, Markets, Order, ParsedQr, Quote, Rate, User, Verification };

/** Test data in the sandbox; a complete submission is approved within seconds. */
export type KycSubmission = {
  email: string;
  firstName: string;
  lastName: string;
  /** YYYY-MM-DD */
  dateOfBirth: string;
  nationality: string;
  type: "ID_CARD" | "PASSPORT" | "DRIVERS_LICENSE" | "RESIDENCE_PERMIT";
  nationalId: string;
  expiryDate: string;
  addressLine1: string;
  city: string;
  countryOfResidence: string;
  /** OCC1 … OCC12 */
  occupation: string;
};

/** Peru only. */
export type QrNetwork = "YAPE" | "PLIN";

export type ParseQrInput = { qrString: string; country?: string; network?: QrNetwork };

export type QuoteInput = {
  qrString: string;
  /** Fiat amount to pay out. */
  amount: number;
  country?: string;
  userId: string;
  /** The payer's Stellar account (G…); the deposit must come from it. */
  fromAddress: string;
  network?: QrNetwork;
};

/** Sandbox only: forces how the simulated payout ends. */
export type SandboxOutcome = "fail" | "pending" | "stuck" | "timeout" | "paidbutfailed";

export type PlaceOrderInput = { quoteId: string; sandboxOutcome?: SandboxOutcome };

const STELLAR_CHAIN_ID = 148;

// A user or order id goes into the path as it is, so it may hold nothing a URL reads as
// structure: no "/", ".", "?", "#", "%" or anything that needs encoding.
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The id, checked before anything is sent; a refused id is a non-retryable BAD_REQUEST. */
function pathId(id: string): string {
  if (!ID.test(id)) throw new GaianError(400, "A Gaian id must be 1 to 128 of A-Z, a-z, 0-9, _ and -; nothing was sent", "BAD_REQUEST");
  return id;
}

export function createGaian(options: GaianOptions) {
  const send = createSend(options);
  const user = (userId: string) => `/api/v2/users/${pathId(userId)}`;
  const orderPath = (orderId: string) => `/api/v2/orders/${pathId(orderId)}`;

  return {
    /** A new user; Gaian makes the id. */
    createUser: (): Promise<User> => send(userSchema, "POST", "/api/v2/users"),

    /** `kycStatus: "PROCESSING"` is not the outcome: poll `markets` for it. 409 when KYC is already on file. */
    submitKyc: async (userId: string, kyc: KycSubmission): Promise<KycResult> =>
      send(kycSchema, "POST", `${user(userId)}/kyc`, { body: kyc }),

    /** Per country code: `APPROVED`, `PENDING`, `NOT_STARTED` or `REJECTED`. */
    markets: async (userId: string): Promise<Markets> =>
      (await send(marketsSchema, "GET", `${user(userId)}/markets`)).markets,

    parseQr: ({ qrString, country, network }: ParseQrInput): Promise<ParsedQr> =>
      send(parsedQrSchema, "POST", "/api/v2/parseQr", { body: { qrString, country, network } }),

    /** A Stellar USDC quote; valid for 120 s and for one order. */
    quote: ({ qrString, amount, country, userId, fromAddress, network }: QuoteInput): Promise<Quote> =>
      send(quoteSchema, "POST", "/api/v2/quote", {
        // Gaian rejects extra properties, so the fields are named one by one.
        body: { qrString, amount, country, userId, fromAddress, network, chainId: STELLAR_CHAIN_ID, settlementCurrency: "USDC" },
      }),

    placeOrder: ({ quoteId, sandboxOutcome }: PlaceOrderInput): Promise<Order> =>
      send(orderSchema, "POST", "/api/v2/orders", {
        body: { quoteId },
        headers: sandboxOutcome && { "x-sandbox-outcome": sandboxOutcome },
      }),

    /** `status`: 0 pending (send the same hash again), 1 verified, 2 failed. None of them throws. */
    verifyOrder: async (orderId: string, transactionHash: string): Promise<Verification> =>
      send(verificationSchema, "POST", `${orderPath(orderId)}/verify`, { body: { transactionHash } }),

    /** Refuses an answer about another order. */
    order: async (orderId: string): Promise<Order> =>
      send(
        orderSchema.refine((order) => order.orderId === orderId, { message: "the answer is about another order", path: ["orderId"] }),
        "GET",
        orderPath(orderId),
      ),

    /** Indicative rates for one country. */
    rate: async (country: string): Promise<Rate[]> =>
      (await send(ratesSchema, "GET", "/api/v2/exchange-rate", { query: { country } })).rates,

    limits: (userId: string, country?: string): Promise<Limits> =>
      send(limitsSchema, "GET", "/api/v2/limits/user", { query: { userId, country } }),
  };
}

export type Gaian = ReturnType<typeof createGaian>;
