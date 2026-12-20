// The seam of the web app. Screens read and write everything through one `Ports` object taken
// from React context: they never import fetch, the wallet, the contract bindings or the prover.
// main.tsx wires the real ports; web/fixtures wires recorded ones for the preview entry and tests.
//
// Domain types mirror docs/architecture/contracts/line.md and quake-registry.md, in camelCase.
// Every `i128` is a decimal string, as in @standby/api: math on them is BigInt, never a float.
import type {
  DemoFamilyResponse,
  ErrorCode,
  FeedQuake,
  Health,
  PayOrderRequest,
  PayOrderResponse,
  PayQuoteRequest,
  PayQuoteResponse,
  PaySendRequest,
  PaySendResponse,
  PayStatusResponse,
  RateResponse,
  Share,
} from "@standby/api";
import { createContext, useContext } from "react";

/** USDC in stroops (7 decimals), a non-negative decimal string: "1085000000" is 108.5 USDC. */
export type Stroops = string;

/** line.md §2 `Rule`. */
export type Rule = {
  minMagX10: number;
  radiusKm: number;
  openSecs: number;
  sinceMs: number;
  maxAgeSecs: number;
};

/** line.md §2 `Cap`: `amount` has 7 decimals of `currency` (a Reflector FX ticker or "USD"). */
export type Cap = { currency: string; amount: string };

/** line.md §2 `LineView`. `home` is the commitment in hex, never a place. `openUntil` is Unix seconds. */
export type Line = {
  lineId: number;
  owner: string;
  recipient: string;
  rule: Rule;
  limit: Stroops;
  used: Stroops;
  home: string | null;
  createdMs: number;
  openUntil: number;
};

/** A payer of a line (line.md §2 `Payer`) with the live SAC reads of line.md §4. */
export type Payer = {
  payer: string;
  weightBps: number;
  cap: Cap;
  /** `usdc.allowance(payer, line)`. */
  allowance: Stroops;
  /** `usdc.balance(payer)`. */
  balance: Stroops;
};

/** Reflector `PriceData`: USD per 1 unit of the currency with 14 decimals; `timestamp` in Unix seconds. */
export type FxPrice = { price: string; timestamp: number };

/** line.md §2 `LedgerEntry`. `delta` is signed: "-375000000". */
export type LedgerEntry = { payer: string; drawn: Stroops; delta: string };

export type SpendStatus = "pending" | "paid" | "refunded";

/** line.md §2 `SpendView`, plus the transaction that emitted `spent` and its ledger close time. */
export type Spend = {
  spendId: number;
  lineId: number;
  amount: Stroops;
  orderRef: string;
  shares: Share[];
  status: SpendStatus;
  txHash: string;
  timeMs: number;
};

/** One `unlocked` event of a line (line.md §7), with its transaction and ledger close time. */
export type Unlock = { quakeId: string; openUntil: number; txHash: string; timeMs: number };

/** quake-registry.md §2 `Quake`: what `get` returns for a confirmed quake. */
export type Quake = {
  quakeId: string;
  timeMs: number;
  latE6: number;
  lonE6: number;
  depthM: number;
  magX10: number;
};

/** A passkey smart account: its contract address (`C…`). */
export type Wallet = { address: string };

/** zone-proof.md §6 `Home`. It stays on the device (INV-8): no port sends it anywhere. */
export type Home = { latE6: number; lonE6: number; salt: bigint };
/** zone-proof.md §6 `Proof`: byte lengths 64, 128, 64. */
export type ZoneProof = { a: Uint8Array; b: Uint8Array; c: Uint8Array };

/** The five `line` functions a browser may send (server-api.md §6), with the arguments of line.md §3. */
export type LineCall =
  | { fn: "create_line"; recipient: string; rule: Rule; limit: Stroops }
  | { fn: "join"; lineId: number; weightBps: number; cap: Cap; allowance: Stroops; liveUntilLedger: number }
  | { fn: "set_home"; lineId: number; commitment: Uint8Array }
  | { fn: "unlock"; lineId: number; quakeId: string; proof: ZoneProof }
  | { fn: "spend"; lineId: number; amount: Stroops; orderRef: string };

/** `id` is the `u32` that `create_line` and `spend` return; null for the other calls. */
export type Submitted = { txHash: string; id: number | null };

/**
 * How many ledgers the wallet signs a call's auth entries for (it passes this to the kit). A call
 * whose answer got lost can still land until then, and never after: the web waits that long
 * before it calls a spend lost (screens/payment.ts).
 */
export const SIGNATURE_LEDGERS = 120;

export type Ports = {
  // Server HTTP API (server-api.md); answers are parsed with the @standby/api schemas.
  health(): Promise<Health>;
  feed(days: number): Promise<FeedQuake[]>;
  rate(country: string): Promise<RateResponse>;
  payQuote(request: PayQuoteRequest): Promise<PayQuoteResponse>;
  payOrder(request: PayOrderRequest): Promise<PayOrderResponse>;
  paySend(request: PaySendRequest): Promise<PaySendResponse>;
  /** `paymentXdr`: the order's, so the server can settle; the line screen reads without it. */
  payStatus(orderId: string, paymentXdr?: string): Promise<PayStatusResponse>;
  /** Seeds a 7-day replay line with three demo payers for a judge's passkey wallet (ADR-0007). */
  demoFamily(recipient: string): Promise<DemoFamilyResponse>;

  // Chain reads and simulations through /api/rpc.
  line(lineId: number): Promise<Line>;
  /** In join order. */
  payers(lineId: number): Promise<Payer[]>;
  /** In join order, one entry per payer. */
  ledger(lineId: number): Promise<LedgerEntry[]>;
  /** Oldest first. */
  spends(lineId: number): Promise<Spend[]>;
  /** Oldest first. */
  unlocks(lineId: number): Promise<Unlock[]>;
  /** Registry `get`: null unless the quake is confirmed. */
  quake(quakeId: string): Promise<Quake | null>;
  /** Reflector `lastprice`; null for a currency the oracle does not list. */
  fxPrice(currency: string): Promise<FxPrice | null>;
  /** `line.zone_inputs`: the five public inputs for this line and quake. */
  zoneInputs(lineId: number, quakeId: string): Promise<bigint[]>;
  /**
   * Display names by address ("Ana · Madrid"). Nothing on-chain holds them, so an address
   * without a name is shown as the address.
   */
  names(lineId: number): Promise<Record<string, string>>;
  /** Ids of the lines whose recipient is this address, oldest first (`line_created` events). */
  linesOf(recipient: string): Promise<number[]>;

  // Passkey wallet (docs/modules/wallet.md): writes go through /api/send.
  wallet: {
    create(name: string): Promise<Wallet>;
    /** Restores this browser's session; with `prompt`, asks for a passkey. Rejects with NO_WALLET when there is none. */
    connect(options?: { prompt?: boolean }): Promise<Wallet>;
    /**
     * Simulates the call, has the passkey sign it and submits it. A line error name (line.md §6)
     * means the simulation before the passkey refused the call and nothing else: mom's payment
     * then signs the same order again. A contract error once the passkey has signed is FAILED.
     */
    signAndSubmit(call: LineCall): Promise<Submitted>;
  };

  /** Mom's home on this device (INV-8). No port sends it anywhere; only its commitment goes on-chain. */
  home: {
    load(): Promise<Home | null>;
    save(home: Home): Promise<void>;
  };

  // Browser prover (zone-proof.md §6).
  zone: {
    randomSalt(): bigint;
    commitHome(home: Home): Uint8Array;
    inZone(home: Home, epicentre: { latE6: number; lonE6: number }, radiusKm: number): boolean;
    prove(home: Home, publicInputs: readonly bigint[]): Promise<ZoneProof>;
  };
};

/** The contract errors of line.md §6 that @standby/api does not already name. */
type LineErrorName =
  | "NoHome"
  | "NotConfirmed"
  | "BelowMagnitude"
  | "BeforeSince"
  | "TooOld"
  | "BadProof"
  | "AlreadySettled";

export type PortErrorCode =
  | ErrorCode
  | LineErrorName
  // The wallet's own codes (docs/modules/wallet.md), so a WalletError maps over unchanged.
  | "CANCELLED"
  | "NO_WALLET"
  | "RELAY_REFUSED"
  | "FAILED"
  // zone-proof.md §6
  | "OUT_OF_ZONE"
  | "COMMITMENT_MISMATCH"
  | "PROVER_FAILED"
  // The request never got an answer.
  | "NETWORK"
  // The answer was not what the contract says.
  | "BAD_RESPONSE"
  // The port is not wired in this build.
  | "UNAVAILABLE"
  // The web's own, in mom's payment (screens/payment.ts): a signed spend never landed before its
  // signature expired; /api/pay/send answered CONFLICT: the order is no longer open after the spend.
  | "SPEND_LOST"
  | "ORDER_CLOSED";

/** Every port rejects with this. Screens pick their text by `code`; `message` is for logs. */
export class PortError extends Error {
  readonly code: PortErrorCode;

  constructor(code: PortErrorCode, message: string) {
    super(message);
    this.name = "PortError";
    this.code = code;
  }
}

/**
 * A port whose module is not in the repo yet. Calling it fails with UNAVAILABLE and names the
 * module; it never answers with a made-up value (INV-7).
 */
export function unavailable(module: string): () => never {
  return () => {
    throw new PortError("UNAVAILABLE", `${module} is not part of this build yet`);
  };
}

export const PortsContext = createContext<Ports | null>(null);

export function usePorts(): Ports {
  const ports = useContext(PortsContext);
  if (!ports) throw new Error("usePorts needs a PortsContext above it");
  return ports;
}
