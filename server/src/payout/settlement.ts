// The settlement key. It signs a payment that passed the INV-9 checks and nothing else.
import { Keypair, Transaction } from "@stellar/stellar-sdk";
import { PayoutError } from "./errors.ts";
import { NETWORK, type CheckedPayment } from "./xdr.ts";

/**
 * Signs a checked payment and returns the signed envelope as base64 XDR: Gaian's transaction,
 * byte for byte, plus one signature. `settlement` is the account id of deployments/testnet.json.
 */
export type SettlementSigner = (payment: CheckedPayment, settlement: string) => string;

/**
 * `secret` is SETTLEMENT_SECRET, which the caller reads from the environment once. The seed stays
 * inside this closure: it is not logged and no message is built from it. The signer refuses with
 * 500 INTERNAL when the seed is missing, is not a seed, or is not the key of the deployment's
 * settlement account (config.md §1).
 */
export function createSettlementSigner(secret: string | undefined): SettlementSigner {
  let keypair: Keypair | null = null;
  try {
    keypair = secret ? Keypair.fromSecret(secret) : null;
  } catch {
    // The SDK's error is dropped on purpose: nothing derived from the value leaves this function.
  }
  return (payment, settlement) => {
    if (!keypair) throw new PayoutError("INTERNAL", "SETTLEMENT_SECRET is not set or is not a secret seed");
    if (keypair.publicKey() !== settlement) {
      throw new PayoutError("INTERNAL", "SETTLEMENT_SECRET is not the key of the deployment's settlement account");
    }
    const transaction = new Transaction(payment.xdr, NETWORK);
    transaction.sign(keypair);
    return transaction.toEnvelope().toXdr("base64");
  };
}
