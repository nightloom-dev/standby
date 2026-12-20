// INV-9: what Gaian's transaction must be before the settlement key signs it. Pure: no clock, no
// network, no key. Everything that is not exactly the order's one USDC payment is refused.
// Gaian sends the XDR only with placeOrder; GET order repeats depositAddress and settlementAmount
// (rounded to 6 decimals), so the web carries the XDR back and it is checked against those.
import { Asset, encodeMuxedAccountToAddress, Networks, Transaction, xdr } from "@stellar/stellar-sdk";
import type { Order } from "../gaian/index.ts";
import { toStroops } from "./stroops.ts";

/** INV-1: a constant. A transaction is hashed and signed for testnet and for no other network. */
export const NETWORK = Networks.TESTNET;

/** The highest fee the settlement account pays for the one payment: 0.1 XLM, in stroops of XLM. */
export const MAX_FEE = 1_000_000;
/** The longest a transaction may stay valid, from now. A signed payment must not be usable days later. */
export const MAX_LIFE_S = 3600;
// A start time this far ahead of our clock still counts as "now".
const CLOCK_SKEW_S = 60;

/** Public ids of deployments/testnet.json that pin the payment. */
export type PaymentTerms = { settlement: string; usdcSac: string };

/** The fields of Gaian's order, placed or fetched again, that the payment must match. */
export type OrderPayment = Pick<Order, "depositAddress" | "settlementAmount">;

declare const checked: unique symbol;

/** A transaction that passed every check. Only `checkPaymentXdr` makes one, and the signer takes nothing else. */
export type CheckedPayment = {
  readonly [checked]: true;
  /** Gaian's `encodedTransaction`, exactly as placeOrder sent it. */
  readonly xdr: string;
  /** Its testnet hash, 64 lower-case hex characters. A signature does not change it. */
  readonly hash: string;
  /** Unix seconds after which the network refuses it. */
  readonly expiresAtS: number;
  /** The order's `settlementAmount` as Gaian wrote it. */
  readonly settlementAmount: string;
  /** What the one payment moves, in stroops, read from the XDR: the amount the spend must match. */
  readonly amount: bigint;
};

export type XdrCheck = { ok: true; payment: CheckedPayment } | { ok: false; reason: string };

const fail = (reason: string): XdrCheck => ({ ok: false, reason });

/** A plain (not muxed) account, equal to `address`. */
const isAccount = (account: xdr.MuxedAccount, address: string): boolean =>
  account.type === "keyTypeEd25519" && encodeMuxedAccountToAddress(account) === address;

// GET order rounds settlementAmount to 6 decimals ("1.808631" for the XDR's 18086311 stroops):
// a figure of at most 6 decimals matches an XDR amount less than 10 stroops away, any other exactly.
const ROUNDED = /^\d+(\.\d{0,6})?$/;
const ROUNDING_STROOPS = 10n;

function matches(amount: bigint, settlementAmount: string, expected: bigint): boolean {
  const off = amount > expected ? amount - expected : expected - amount;
  return off === 0n || (ROUNDED.test(settlementAmount) && off < ROUNDING_STROOPS);
}

function check(encodedTransaction: string | null | undefined, order: OrderPayment, terms: PaymentTerms, nowMs: number): XdrCheck {
  const { depositAddress, settlementAmount } = order;
  if (!encodedTransaction) return fail("there is no payment XDR");
  if (!depositAddress || !settlementAmount) return fail("the order lacks depositAddress or settlementAmount");
  const expected = toStroops(settlementAmount);
  if (expected === null || expected <= 0n) return fail("the order's settlementAmount is not a positive amount in whole stroops");

  const envelope = xdr.TransactionEnvelope.fromXdr(encodedTransaction, "base64");
  // The decoder skips some characters. Only the canonical text passes, so the bytes checked here
  // are the bytes that get signed and the bytes any other decoder reads.
  if (envelope.toXdr("base64") !== encodedTransaction) return fail("encodedTransaction is not canonical base64 XDR");
  if (envelope.type !== "envelopeTypeTx") return fail("the envelope is a fee bump or a legacy transaction");
  const { tx, signatures } = envelope.v1;
  if (signatures.length > 0) return fail("the transaction already carries a signature");
  if (!isAccount(tx.sourceAccount, terms.settlement)) return fail("the source is not the settlement account");
  if (tx.fee > MAX_FEE) return fail(`the fee is above ${MAX_FEE} stroops`);

  // Plain time bounds only. No bounds at all would never expire; the V2 form carries ledger
  // bounds, sequence conditions and extra signers, none of which this payment needs.
  if (tx.cond.type !== "precondTime") return fail("the preconditions are not plain time bounds");
  const { minTime, maxTime } = tx.cond.timeBounds;
  const nowS = BigInt(Math.floor(nowMs / 1000));
  if (minTime > nowS + BigInt(CLOCK_SKEW_S)) return fail("the transaction is not valid yet");
  if (maxTime === 0n || maxTime > nowS + BigInt(MAX_LIFE_S)) return fail(`the transaction stays valid for more than ${MAX_LIFE_S} s`);
  if (tx.ext.type !== "v0") return fail("the transaction carries Soroban data");

  // GET order does not repeat the memo: it is only required to be there, as Gaian's MEMO_TEXT.
  if (tx.memo.type !== "memoText" || tx.memo.text.bytes.length === 0) return fail("the memo is not a non-empty MEMO_TEXT");

  const [operation, ...others] = tx.operations;
  if (!operation || others.length > 0 || operation.body.type !== "payment") return fail("the transaction is not exactly one payment");
  if (operation.sourceAccount && !isAccount(operation.sourceAccount, terms.settlement)) {
    return fail("the payment's own source is not the settlement account");
  }
  const { destination, asset: paid, amount } = operation.body.paymentOp;
  if (encodeMuxedAccountToAddress(destination) !== depositAddress) return fail("the destination is not the order's depositAddress");

  // The contract id of a classic asset follows from its code and issuer, so this one comparison
  // pins both to the USDC of the deployment file.
  const asset = Asset.fromOperation(paid);
  if (asset.contractId(NETWORK) !== terms.usdcSac) return fail("the asset is not the testnet USDC of the deployment");
  if (!matches(amount, settlementAmount, expected)) return fail("the amount is not the order's settlementAmount");

  const hash = Buffer.from(new Transaction(encodedTransaction, NETWORK).hash()).toString("hex");
  const payment = { xdr: encodedTransaction, hash, expiresAtS: Number(maxTime), settlementAmount, amount };
  return { ok: true, payment: payment as CheckedPayment };
}

/**
 * Checks Gaian's `encodedTransaction` against the order (server-api.md §7 step 5.2). Passes only a
 * plain, unsigned transaction from the settlement account with one payment of the order's
 * `settlementAmount` (within Gaian's 6-decimal rounding) in the deployment's USDC to the order's
 * `depositAddress`, with a MEMO_TEXT, a fee of at most `MAX_FEE` and time bounds that end within
 * `MAX_LIFE_S`. Whether the transaction has already expired is not checked: an expired
 * transaction cannot land, and the caller still needs the hash of one that landed earlier.
 */
export function checkPaymentXdr(encodedTransaction: string | null | undefined, order: OrderPayment, terms: PaymentTerms, nowMs: number): XdrCheck {
  try {
    return check(encodedTransaction, order, terms, nowMs);
  } catch {
    // Not base64, not an envelope, an asset code the SDK refuses: whatever cannot be read is not signed.
    return fail("encodedTransaction cannot be read as a transaction envelope");
  }
}
