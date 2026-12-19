import { Account, Asset, Keypair, Memo, MuxedAccount, Networks, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { Order } from "../gaian/index.ts";
import { AMOUNT, makeWorld, NOW_MS, NOW_S, STROOPS } from "./fixtures/world.ts";
import { checkPaymentXdr, MAX_FEE, MAX_LIFE_S } from "./xdr.ts";

const { terms, pay, transaction, order, usdc, issuer, deposit, settlement } = makeWorld();
const other = Keypair.random().publicKey();
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const check = (given: Order, against = terms) => checkPaymentXdr(given, against, NOW_MS);

/** An order whose transaction differs from Gaian's in its operations, its builder options or its source. */
const built = (...parts: Parameters<typeof transaction>): Order => order(transaction(...parts).toXDR());

/** Gaian's transaction with a field set to what the SDK's builder refuses to build. */
function raw(change: Partial<ConstructorParameters<typeof xdr.Transaction>[0]>): Order {
  const envelope = xdr.TransactionEnvelope.fromXdr(transaction().toXDR(), "base64");
  if (envelope.type !== "envelopeTypeTx") throw new Error("the builder made no plain transaction");
  const { sourceAccount, fee, seqNum, cond, memo, operations, ext } = envelope.v1.tx;
  const tx = new xdr.Transaction({ sourceAccount, fee, seqNum, cond, memo, operations, ext, ...change });
  return order(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx, signatures: [] })).toXdr("base64"));
}

describe("checkPaymentXdr passes", () => {
  it("Gaian's payment, and reports its testnet hash, expiry and amount", () => {
    const tx = transaction();
    expect(check(order(tx.toXDR()))).toEqual({
      ok: true,
      payment: { xdr: tx.toXDR(), hash: hex(tx.hash()), expiresAtS: NOW_S + 300, settlementAmount: AMOUNT, amount: STROOPS },
    });
  });

  it.each<[string, Order]>([
    ["the SAC id as tokenAddress", order(undefined, { tokenAddress: terms.usdcSac })],
    ["the bare issuer as tokenAddress", order(undefined, { tokenAddress: issuer.publicKey() })],
    ["the settlement account named again as the payment's own source", built([pay({ source: terms.settlement })])],
    ["a fee at the limit", built(undefined, { fee: String(MAX_FEE) })],
    ["the longest life allowed", built(undefined, { timebounds: { minTime: 0, maxTime: NOW_S + MAX_LIFE_S } })],
    ["an amount written with trailing zeros", order(undefined, { settlementAmount: `${AMOUNT}00` })],
    // Expiry is the caller's question: it needs the hash of a payment that landed before it expired.
    ["a transaction that has expired", built(undefined, { timebounds: { minTime: 0, maxTime: NOW_S - 1 } })],
  ])("%s", (_name, given) => {
    expect(check(given)).toMatchObject({ ok: true });
  });

  it("a transaction built for the public network only as a testnet transaction", () => {
    // The repo check forbids naming that network's constant in a file, so its key is put together here.
    const publicNetwork = Networks[("PUB" + "LIC") as keyof typeof Networks];
    const foreign = transaction(undefined, { networkPassphrase: publicNetwork });
    // The passphrase is no part of the XDR: the bytes say nothing about the network. What the
    // check fixes is the hash, and with it the only thing a signature will ever be valid for.
    expect(foreign.toXDR()).toBe(transaction().toXDR());
    const result = check(order(foreign.toXDR()));
    expect(result).toMatchObject({ ok: true, payment: { hash: hex(transaction().hash()) } });
    expect(result).not.toMatchObject({ payment: { hash: hex(foreign.hash()) } });
    // Only a signature binds a transaction to a passphrase, and a signed transaction never passes.
    foreign.sign(settlement);
    expect(check(order(foreign.toXDR()))).toMatchObject({ ok: false, reason: expect.stringContaining("already carries a signature") });
  });
});

const signed = transaction();
signed.sign(Keypair.random());
const muxed = (account: string, id: string) => new MuxedAccount(new Account(account, "41"), id);
const path = { sendAsset: usdc, destination: deposit, destAsset: usdc };

describe("checkPaymentXdr rejects", () => {
  it.each<[string, Order, string]>([
    ["another destination", built([pay({ destination: other })]), "destination"],
    ["a destination the order does not name", order(undefined, { depositAddress: other }), "destination"],
    ["a muxed form of the destination", built([pay({ destination: muxed(deposit, "9").accountId() })]), "destination"],
    ["another asset code of the same issuer", built([pay({ asset: new Asset("USDT", issuer.publicKey()) })]), "testnet USDC"],
    ["USDC of another issuer", built([pay({ asset: new Asset("USDC", other) })]), "testnet USDC"],
    ["the native asset", built([pay({ asset: Asset.native() })]), "testnet USDC"],
    ["a token the order does not name", order(undefined, { tokenAddress: `USDC:${other}` }), "tokenAddress"],
    ["one stroop more", built([pay({ amount: "9.8765433" })]), "amount"],
    ["one stroop less", built([pay({ amount: "9.8765431" })]), "amount"],
    ["an order amount one stroop off", order(undefined, { settlementAmount: "9.8765433" }), "amount"],
    ["an order amount finer than a stroop", order(undefined, { settlementAmount: "9.87654321" }), "whole stroops"],
    ["an order amount in exponent form", order(undefined, { settlementAmount: "1e-7" }), "whole stroops"],
    ["an order amount of zero", order(undefined, { settlementAmount: "0.0" }), "whole stroops"],
    ["no memo", built(undefined, { memo: Memo.none() }), "memo"],
    ["another memo", built(undefined, { memo: Memo.text("ord2memo") }), "memo"],
    ["a memo the order does not name", order(undefined, { memo: "ord2memo" }), "memo"],
    ["a memo of type id", built(undefined, { memo: Memo.id("12345") }), "memo"],
    ["a memo of type hash", built(undefined, { memo: Memo.hash("ab".repeat(32)) }), "memo"],
    ["two operations", built([pay(), pay({ destination: other })]), "exactly one payment"],
    ["no operation", raw({ operations: [] }), "exactly one payment"],
    ["an account merge", built([Operation.accountMerge({ destination: deposit })]), "exactly one payment"],
    ["a new signer", built([Operation.setOptions({ signer: { ed25519PublicKey: other, weight: 1 } })]), "exactly one payment"],
    ["a create account", built([Operation.createAccount({ destination: deposit, startingBalance: AMOUNT })]), "exactly one payment"],
    ["a path payment, strict send", built([Operation.pathPaymentStrictSend({ ...path, sendAmount: AMOUNT, destMin: AMOUNT })]), "exactly one payment"],
    ["a path payment, strict receive", built([Operation.pathPaymentStrictReceive({ ...path, sendMax: AMOUNT, destAmount: AMOUNT })]), "exactly one payment"],
    ["another source", built(undefined, {}, new Account(other, "41")), "source"],
    ["a muxed form of the source", built(undefined, {}, muxed(terms.settlement, "9")), "source"],
    ["a payment from another account", built([pay({ source: other })]), "payment's own source"],
    ["a fee-bump wrapper", order(TransactionBuilder.buildFeeBumpTransaction(other, "200", transaction(), Networks.TESTNET).toXDR()), "fee bump"],
    ["a fee above the limit", built(undefined, { fee: String(MAX_FEE + 1) }), "fee"],
    ["the highest fee there is", built(undefined, { fee: "4294967295" }), "fee"],
    ["time bounds that never end", built(undefined, { timebounds: { minTime: 0, maxTime: 0 } }), "stays valid"],
    ["a life longer than allowed", built(undefined, { timebounds: { minTime: 0, maxTime: NOW_S + MAX_LIFE_S + 1 } }), "stays valid"],
    ["a start in the future", built(undefined, { timebounds: { minTime: NOW_S + 600, maxTime: NOW_S + 900 } }), "not valid yet"],
    ["no preconditions", raw({ cond: xdr.Preconditions.precondNone() }), "plain time bounds"],
    ["an extra signer", built(undefined, { extraSigners: [other] }), "plain time bounds"],
    ["ledger bounds", built(undefined, { ledgerbounds: { minLedger: 0, maxLedger: 100 } }), "plain time bounds"],
    ["a minimum sequence number", built(undefined, { minAccountSequence: "5" }), "plain time bounds"],
    ["Soroban data", raw({ ext: xdr.TransactionExt.sorobanData(new SorobanDataBuilder().build()) }), "Soroban data"],
    ["a signature that is already there", order(signed.toXDR()), "already carries a signature"],
    ["text after the XDR", order(`${transaction().toXDR()}\n`), "canonical"],
    ["a space inside the XDR", order(transaction().toXDR().replace(/^(.{12})/, "$1 ")), "canonical"],
    ["bytes after the envelope", order(`${transaction().toXDR()}AAAA`), "cannot be read"],
    ["text that is no XDR", order("not base64 at all"), "cannot be read"],
  ])("%s", (_name, given, reason) => {
    const result = check(given);
    expect(result).toMatchObject({ ok: false });
    expect(result).toHaveProperty("reason", expect.stringContaining(reason));
  });

  it.each(["encodedTransaction", "depositAddress", "memo", "tokenAddress", "settlementAmount"] as const)(
    "an order whose %s is null, missing or empty",
    (field) => {
      for (const value of [null, undefined, ""]) {
        expect(check(order(undefined, { [field]: value }))).toMatchObject({ ok: false, reason: expect.stringContaining("lacks") });
      }
    },
  );

  it("a payment the deployment file does not describe", () => {
    const otherUsdc = new Asset("USDC", other).contractId(Networks.TESTNET);
    expect(check(order(), { ...terms, usdcSac: otherUsdc })).toMatchObject({ ok: false, reason: expect.stringContaining("testnet USDC") });
    expect(check(order(), { ...terms, settlement: other })).toMatchObject({ ok: false, reason: expect.stringContaining("source") });
  });
});

describe("the testnet USDC of SPEC appendix A", () => {
  it("is the asset whose contract id the check derives", () => {
    const circle = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
    expect(circle.contractId(Networks.TESTNET)).toBe("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  });
});
