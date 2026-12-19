// INV-9: what Gaian's transaction must be before the settlement key signs it. Pure: no clock, no
// network, no key. Everything that is not exactly the order's one USDC payment is refused.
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

export type OrderPayment = Pick<Order, "encodedTransaction" | "depositAddress" | "memo" | "tokenAddress" | "settlementAmount">;

declare const checked: unique symbol;

/** A transaction that passed every check. Only `checkPaymentXdr` makes one, and the signer takes nothing else. */
export type CheckedPayment = {
  readonly [checked]: true;
  /** Gaian's `encodedTransaction`, exactly as received. */
  readonly xdr: string;
  /** Its testnet hash, 64 lower-case hex characters. A signature does not change it. */
  readonly hash: string;
  /** Unix seconds after which the network refuses it. */
  readonly expiresAtS: number;
  /** The order's `settlementAmount` as Gaian wrote it, and the same in stroops: what the one payment moves. */
  readonly settlementAmount: string;
  readonly amount: bigint;
};

export type XdrCheck = { ok: true; payment: CheckedPayment } | { ok: false; reason: string };

const fail = (reason: string): XdrCheck => ({ ok: false, reason });

/** A plain (not muxed) account, equal to `address`. */
const isAccount = (account: xdr.MuxedAccount, address: string): boolean =>
  account.type === "keyTypeEd25519" && encodeMuxedAccountToAddress(account) === address;

function check(order: OrderPayment, terms: PaymentTerms, nowMs: number): XdrCheck {
  const { encodedTransaction, depositAddress, memo, tokenAddress, settlementAmount } = order;
  if (!encodedTransaction || !depositAddress || !memo || !tokenAddress || !settlementAmount) {
    return fail("the order lacks encodedTransaction, depositAddress, memo, tokenAddress or settlementAmount");
  }
  const amount = toStroops(settlementAmount);
  if (amount === null || amount <= 0n) return fail("the order's settlementAmount is not a positive amount in whole stroops");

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

  if (tx.memo.type !== "memoText" || !Buffer.from(tx.memo.text.bytes).equals(Buffer.from(memo, "utf8"))) {
    return fail("the memo is not MEMO_TEXT equal to the order's memo");
  }

  const [operation, ...others] = tx.operations;
  if (!operation || others.length > 0 || operation.body.type !== "payment") return fail("the transaction is not exactly one payment");
  if (operation.sourceAccount && !isAccount(operation.sourceAccount, terms.settlement)) {
    return fail("the payment's own source is not the settlement account");
  }
  const { destination, asset: paid, amount: stroops } = operation.body.paymentOp;
  if (encodeMuxedAccountToAddress(destination) !== depositAddress) return fail("the destination is not the order's depositAddress");

  // The contract id of a classic asset follows from its code and issuer, so this one comparison
  // pins both to the USDC of the deployment file.
  const asset = Asset.fromOperation(paid);
  if (asset.contractId(NETWORK) !== terms.usdcSac) return fail("the asset is not the testnet USDC of the deployment");
  // The form of Gaian's tokenAddress is unverified: the three usual names of this same asset pass.
  const issuer = asset.getIssuer();
  if (![terms.usdcSac, `${asset.getCode()}:${issuer}`, issuer].includes(tokenAddress)) return fail("the asset is not the order's tokenAddress");
  if (stroops !== amount) return fail("the amount is not the order's settlementAmount");

  const hash = Buffer.from(new Transaction(encodedTransaction, NETWORK).hash()).toString("hex");
  const payment = { xdr: encodedTransaction, hash, expiresAtS: Number(maxTime), settlementAmount, amount };
  return { ok: true, payment: payment as CheckedPayment };
}

/**
 * Checks Gaian's `encodedTransaction` against the order it came with (server-api.md §7 step 5.3).
 * Passes only a plain, unsigned transaction from the settlement account with one payment of the
 * order's `settlementAmount` in the deployment's USDC to the order's `depositAddress`, with the
 * order's `memo` as MEMO_TEXT, a fee of at most `MAX_FEE` and time bounds that end within
 * `MAX_LIFE_S`. Whether the transaction has already expired is not checked: an expired
 * transaction cannot land, and the caller still needs the hash of one that landed earlier.
 */
export function checkPaymentXdr(order: OrderPayment, terms: PaymentTerms, nowMs: number): XdrCheck {
  try {
    return check(order, terms, nowMs);
  } catch {
    // Not base64, not an envelope, an asset code the SDK refuses: whatever cannot be read is not signed.
    return fail("encodedTransaction cannot be read as a transaction envelope");
  }
}
