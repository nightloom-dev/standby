// What the payout module is given (PayoutDeps) and what one request works with (Flow).
import type { Gaian } from "../gaian/index.ts";
import type { ChainPort } from "./chain.ts";
import type { SettlementSigner } from "./settlement.ts";
import type { PaymentRpc } from "./submit.ts";

/** The calls of the Gaian sandbox client that the pay flow uses. */
export type GaianPort = Pick<Gaian, "parseQr" | "quote" | "placeOrder" | "verifyOrder" | "order" | "rate">;

/** Public ids of deployments/testnet.json that the pay flow checks against. */
export type Terms = { line: string; usdcSac: string; settlement: string };

export type PayoutDeps = {
  /** The Gaian client; null when GAIAN_API_KEY or GAIAN_API_SECRET is not set. */
  gaian: GaianPort | null;
  /** GAIAN_USER_ID: the sandbox user whose wallet is the settlement account. */
  gaianUserId: string | undefined;
  chain: ChainPort;
  /** The ids of `Terms` as deployments/testnet.json has them; null before the first deploy. */
  deployment: () => Promise<{ [id in keyof Terms]: string | null }>;
  payments: PaymentRpc;
  sign: SettlementSigner;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
};

/** One request's view of the deps: configuration is present, the clock is read once. */
export type Flow = Pick<PayoutDeps, "chain" | "payments" | "sign"> & { gaian: GaianPort; terms: Terms; nowMs: number };
