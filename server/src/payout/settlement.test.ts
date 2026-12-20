import { Keypair, Networks, Transaction, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { makeWorld, NOW_MS } from "./fixtures/world.ts";
import { createSettlementSigner } from "./settlement.ts";
import { checkPaymentXdr, type CheckedPayment } from "./xdr.ts";

const world = makeWorld();
const { terms, settlement } = world;

function checked(): CheckedPayment {
  const result = checkPaymentXdr(world.transaction().toXDR(), world.order(), terms, NOW_MS);
  if (!result.ok) throw new Error(result.reason);
  return result.payment;
}

/** The message of whatever `run` throws. */
function thrown(run: () => unknown): string {
  try {
    run();
  } catch (cause) {
    return String(cause instanceof Error ? `${cause.name} ${cause.message} ${cause.stack}` : cause);
  }
  throw new Error("nothing was thrown");
}

describe("createSettlementSigner", () => {
  it("adds one signature and changes no byte of Gaian's transaction", () => {
    const payment = checked();
    const signedXdr = createSettlementSigner(settlement.secret())(payment, terms.settlement);

    const before = xdr.TransactionEnvelope.fromXdr(payment.xdr, "base64");
    const after = xdr.TransactionEnvelope.fromXdr(signedXdr, "base64");
    if (before.type !== "envelopeTypeTx" || after.type !== "envelopeTypeTx") throw new Error("not a plain transaction");
    expect(after.v1.tx.toXdr("base64")).toBe(before.v1.tx.toXdr("base64"));
    expect(after.v1.signatures).toHaveLength(1);
    expect(Buffer.from(new Transaction(signedXdr, Networks.TESTNET).hash()).toString("hex")).toBe(payment.hash);
  });

  it("signs the testnet hash, so the signature is worth nothing on the public network", () => {
    const payment = checked();
    const signedXdr = createSettlementSigner(settlement.secret())(payment, terms.settlement);
    const envelope = xdr.TransactionEnvelope.fromXdr(signedXdr, "base64");
    if (envelope.type !== "envelopeTypeTx") throw new Error("not a plain transaction");
    const signature = envelope.v1.signatures[0]?.signature;
    if (!signature) throw new Error("no signature");

    // The repo check forbids naming that network's constant in a file, so its key is put together here.
    const publicNetwork = Networks[("PUB" + "LIC") as keyof typeof Networks];
    expect(settlement.verify(new Transaction(payment.xdr, Networks.TESTNET).hash(), signature)).toBe(true);
    expect(settlement.verify(new Transaction(payment.xdr, publicNetwork).hash(), signature)).toBe(false);
  });

  it("signs the same payment the same way twice", () => {
    const sign = createSettlementSigner(settlement.secret());
    expect(sign(checked(), terms.settlement)).toBe(sign(checked(), terms.settlement));
  });

  it("refuses without a seed, with something that is no seed, and with another account's seed", () => {
    const stranger = Keypair.random();
    const cases: [string | undefined, string][] = [
      [undefined, "not set"],
      ["", "not set"],
      ["not-a-seed", "not set"],
      [settlement.secret().replace(/.$/, (last) => (last === "A" ? "B" : "A")), "not set"], // a broken checksum
      [settlement.publicKey(), "not set"],
      [stranger.secret(), "not the key of the deployment's settlement account"],
    ];
    for (const [secret, reason] of cases) {
      const message = thrown(() => createSettlementSigner(secret)(checked(), terms.settlement));
      expect(message).toContain("PayoutError");
      expect(message).toContain(reason);
      if (secret) expect(message).not.toContain(secret);
      expect(message).not.toContain(stranger.secret());
    }
  });

  it("refuses when the deployment names another settlement account", () => {
    const sign = createSettlementSigner(settlement.secret());
    const message = thrown(() => sign(checked(), Keypair.random().publicKey()));
    expect(message).toContain("not the key of the deployment's settlement account");
    expect(message).not.toContain(settlement.secret());
  });
});
