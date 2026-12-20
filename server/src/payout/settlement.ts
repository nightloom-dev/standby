// The settlement key. It signs a payment that passed the INV-9 checks and nothing else.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Address, contract, Keypair, Transaction, xdr } from "@stellar/stellar-sdk";
import { PayoutError } from "./errors.ts";
import { NETWORK, type CheckedPayment } from "./xdr.ts";

/**
 * Signs a checked payment and returns the signed envelope as base64 XDR: Gaian's transaction,
 * byte for byte, plus one signature. `settlement` is the account id of deployments/testnet.json.
 */
export type SettlementSigner = ((payment: CheckedPayment, settlement: string) => string) & {
  /** `${xdr}.${mac}`: Gaian's XDR bound to its order by an HMAC under a key derived from the seed. Opaque to the web. */
  seal(orderId: string, xdr: string): string;
  /** The XDR of a value `seal` made for this order; null for anything else (forged, or another order's). */
  unseal(orderId: string, sealed: string): string | null;
};

/**
 * The same key, also authorizing one contract call without being its transaction's source
 * (`line.settle`): it signs an authorization entry only when the entry's root call is `fn` of `contractId`.
 */
export type SettlementKey = SettlementSigner & {
  authorize(settlement: string, contractId: string, fn: string): contract.SignAuthEntry;
};

/** True when the authorization preimage's root invocation is `fn` of `contractId`. */
function invokes(preimageXdr: string, contractId: string, fn: string): boolean {
  const preimage = xdr.HashIdPreimage.fromXdr(preimageXdr, "base64");
  if (preimage.type !== "envelopeTypeSorobanAuthorization" && preimage.type !== "envelopeTypeSorobanAuthorizationWithAddress") return false;
  const root = preimage.value.invocation.function;
  if (root.type !== "sorobanAuthorizedFunctionTypeContractFn") return false;
  const { contractAddress, functionName } = root.value;
  return Address.fromScAddress(contractAddress).toString() === contractId && functionName.toString() === fn;
}

/**
 * `secret` is SETTLEMENT_SECRET, which the caller reads from the environment once. The seed stays
 * inside this closure: it is not logged and no message is built from it. The signer refuses with
 * 500 INTERNAL when the seed is missing, is not a seed, or is not the key of the deployment's
 * settlement account (config.md §1).
 */
export function createSettlementSigner(secret: string | undefined): SettlementKey {
  let keypair: Keypair | null = null;
  try {
    keypair = secret ? Keypair.fromSecret(secret) : null;
  } catch {
    // The SDK's error is dropped on purpose: nothing derived from the value leaves this function.
  }
  const keyOf = (settlement: string): Keypair => {
    if (!keypair) throw new PayoutError("INTERNAL", "SETTLEMENT_SECRET is not set or is not a secret seed");
    if (keypair.publicKey() !== settlement) {
      throw new PayoutError("INTERNAL", "SETTLEMENT_SECRET is not the key of the deployment's settlement account");
    }
    return keypair;
  };
  // The MAC key is derived from the seed, so the server needs no other secret and keeps no state.
  const macKey = keypair ? createHash("sha256").update(`standby/payment-xdr/v1${secret}`).digest() : null;
  const macOf = (orderId: string, payment: string): string => {
    if (!macKey) throw new PayoutError("INTERNAL", "SETTLEMENT_SECRET is not set or is not a secret seed");
    return createHmac("sha256", macKey).update(`${orderId}.${payment}`).digest("base64url");
  };
  const signPayment = (payment: CheckedPayment, settlement: string): string => {
    const keypair = keyOf(settlement);
    const transaction = new Transaction(payment.xdr, NETWORK);
    transaction.sign(keypair);
    return transaction.toEnvelope().toXdr("base64");
  };
  const sign: SettlementSigner = Object.assign(signPayment, {
    seal: (orderId: string, payment: string) => `${payment}.${macOf(orderId, payment)}`,
    unseal(orderId: string, sealed: string): string | null {
      // Base64 has no ".", so the last one splits the XDR from the MAC.
      const dot = sealed.lastIndexOf(".");
      if (dot < 0) return null;
      const payment = sealed.slice(0, dot);
      const given = Buffer.from(sealed.slice(dot + 1));
      const expected = Buffer.from(macOf(orderId, payment));
      return given.length === expected.length && timingSafeEqual(given, expected) ? payment : null;
    },
  });
  return Object.assign(sign, {
    authorize(settlement: string, contractId: string, fn: string): contract.SignAuthEntry {
      const { signAuthEntry } = contract.basicNodeSigner(keyOf(settlement), NETWORK);
      return async (preimage, options) => {
        if (!invokes(preimage, contractId, fn)) throw new PayoutError("INTERNAL", `The settlement key authorizes ${fn} of the line contract only`);
        return signAuthEntry(preimage, options);
      };
    },
  });
}
