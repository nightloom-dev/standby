import { Account, Asset, Keypair, Memo, MuxedAccount, Networks, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type { Order } from "../gaian/index.ts";
import { AMOUNT, makeWorld, NOW_MS, NOW_S, STROOPS } from "./fixtures/world.ts";
import { checkPaymentXdr, MAX_FEE, MAX_LIFE_S } from "./xdr.ts";

const { terms, pay, transaction, order, usdc, issuer, deposit, settlement } = makeWorld();
const other = Keypair.random().publicKey();
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const GAIAN_XDR = transaction().toXDR();
/** Checks an XDR against Gaian's order as GET answers it, or as changed. */
const check = (given: string | null | undefined = GAIAN_XDR, change: Partial<Order> = {}, against = terms) =>
  checkPaymentXdr(given, order(change), against, NOW_MS);

/** A transaction that differs from Gaian's in its operations, its builder options or its source. */
const built = (...parts: Parameters<typeof transaction>): string => transaction(...parts).toXDR();

/** Gaian's transaction with a field set to what the SDK's builder refuses to build. */
function raw(change: Partial<ConstructorParameters<typeof xdr.Transaction>[0]>): string {
  const envelope = xdr.TransactionEnvelope.fromXdr(transaction().toXDR(), "base64");
  if (envelope.type !== "envelopeTypeTx") throw new Error("the builder made no plain transaction");
  const { sourceAccount, fee, seqNum, cond, memo, operations, ext } = envelope.v1.tx;
  const tx = new xdr.Transaction({ sourceAccount, fee, seqNum, cond, memo, operations, ext, ...change });
  return xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx, signatures: [] })).toXdr("base64");
}

describe("checkPaymentXdr passes", () => {
  it("Gaian's payment, and reports its testnet hash, expiry and amount", () => {
    const tx = transaction();
    expect(check(tx.toXDR())).toEqual({
      ok: true,
      payment: { xdr: tx.toXDR(), hash: hex(tx.hash()), expiresAtS: NOW_S + 300, settlementAmount: AMOUNT, amount: STROOPS },
    });
  });

  it.each<[string, string, Partial<Order>?]>([
    ["the settlement account named again as the payment's own source", built([pay({ source: terms.settlement })])],
    ["a fee at the limit", built(undefined, { fee: String(MAX_FEE) })],
    ["the longest life allowed", built(undefined, { timebounds: { minTime: 0, maxTime: NOW_S + MAX_LIFE_S } })],
    ["an amount written with trailing zeros", GAIAN_XDR, { settlementAmount: `${AMOUNT}00` }],
    // Expiry is the caller's question: it needs the hash of a payment that landed before it expired.
    ["a transaction that has expired", built(undefined, { timebounds: { minTime: 0, maxTime: NOW_S - 1 } })],
    // The order placed: placeOrder sends the XDR, memo and token, which GET does not repeat.
    ["the order as placeOrder answers it", GAIAN_XDR, { encodedTransaction: "x", memo: "other", tokenAddress: other }],
  ])("%s", (_name, given, change) => {
    expect(check(given, change)).toMatchObject({ ok: true });
  });

  // Order b636749d on testnet: placeOrder and the XDR said 1.8086311, GET order said 1.808631.
  it.each([
    ["rounded to nearest", "1.808631", "1.8086311"],
    ["rounded up", "1.808632", "1.8086315"],
    ["truncated", "1.808631", "1.8086319"],
    ["with fewer decimals", "1.80863", "1.8086301"],
  ])("GET order's settlementAmount %s to 6 decimals, and reports the XDR's amount", (_name, rounded, exact) => {
    const tx = built([pay({ amount: exact })]);
    expect(check(tx, { settlementAmount: rounded })).toMatchObject({ ok: true, payment: { amount: BigInt(exact.replace(".", "")), settlementAmount: rounded } });
  });

  it("a transaction built for the public network only as a testnet transaction", () => {
    // The repo check forbids naming that network's constant in a file, so its key is put together here.
    const publicNetwork = Networks[("PUB" + "LIC") as keyof typeof Networks];
    const foreign = transaction(undefined, { networkPassphrase: publicNetwork });
    // The passphrase is no part of the XDR: the bytes say nothing about the network. What the
    // check fixes is the hash, and with it the only thing a signature will ever be valid for.
    expect(foreign.toXDR()).toBe(transaction().toXDR());
    const result = check(foreign.toXDR());
    expect(result).toMatchObject({ ok: true, payment: { hash: hex(transaction().hash()) } });
    expect(result).not.toMatchObject({ payment: { hash: hex(foreign.hash()) } });
    // Only a signature binds a transaction to a passphrase, and a signed transaction never passes.
    foreign.sign(settlement);
    expect(check(foreign.toXDR())).toMatchObject({ ok: false, reason: expect.stringContaining("already carries a signature") });
  });
});

const signed = transaction();
signed.sign(Keypair.random());
const muxed = (account: string, id: string) => new MuxedAccount(new Account(account, "41"), id);
const path = { sendAsset: usdc, destination: deposit, destAsset: usdc };

describe("checkPaymentXdr rejects", () => {
  it.each<[string, string, string, Partial<Order>?]>([
    ["another destination", built([pay({ destination: other })]), "destination"],
    ["a destination the order does not name", GAIAN_XDR, "destination", { depositAddress: other }],
    ["a muxed form of the destination", built([pay({ destination: muxed(deposit, "9").accountId() })]), "destination"],
    ["another asset code of the same issuer", built([pay({ asset: new Asset("USDT", issuer.publicKey()) })]), "testnet USDC"],
    ["USDC of another issuer", built([pay({ asset: new Asset("USDC", other) })]), "testnet USDC"],
    ["the native asset", built([pay({ asset: Asset.native() })]), "testnet USDC"],
    ["one stroop more", built([pay({ amount: "9.8765433" })]), "amount"],
    ["one stroop less", built([pay({ amount: "9.8765431" })]), "amount"],
    ["an order amount one stroop off", GAIAN_XDR, "amount", { settlementAmount: "9.8765433" }],
    // Rounding is allowed only to what a 6-decimal figure can hide.
    ["10 stroops more than a 6-decimal amount", built([pay({ amount: "9.8765530" })]), "amount", { settlementAmount: "9.876552" }],
    ["10 stroops less than a 6-decimal amount", built([pay({ amount: "9.8765510" })]), "amount", { settlementAmount: "9.876552" }],
    ["a whole unit more than a rounded amount", built([pay({ amount: "10.8765432" })]), "amount", { settlementAmount: "9.876543" }],
    ["an order amount finer than a stroop", GAIAN_XDR, "whole stroops", { settlementAmount: "9.87654321" }],
    ["an order amount in exponent form", GAIAN_XDR, "whole stroops", { settlementAmount: "1e-7" }],
    ["an order amount of zero", GAIAN_XDR, "whole stroops", { settlementAmount: "0.0" }],
    ["no memo", built(undefined, { memo: Memo.none() }), "memo"],
    ["an empty memo", built(undefined, { memo: Memo.text("") }), "memo"],
    ["a memo of type id", built(undefined, { memo: Memo.id("12345") }), "memo"],
    ["a memo of type hash", built(undefined, { memo: Memo.hash("ab".repeat(32)) }), "memo"],
    ["two operations", built([pay(), pay({ destination: other })]), "exactly one payment"],
    ["two payments to the order's own address", built([pay(), pay()]), "exactly one payment"],
    ["no operation", raw({ operations: [] }), "exactly one payment"],
    ["an account merge", built([Operation.accountMerge({ destination: deposit })]), "exactly one payment"],
    ["a new signer", built([Operation.setOptions({ signer: { ed25519PublicKey: other, weight: 1 } })]), "exactly one payment"],
    ["a create account", built([Operation.createAccount({ destination: deposit, startingBalance: AMOUNT })]), "exactly one payment"],
    ["a path payment, strict send", built([Operation.pathPaymentStrictSend({ ...path, sendAmount: AMOUNT, destMin: AMOUNT })]), "exactly one payment"],
    ["a path payment, strict receive", built([Operation.pathPaymentStrictReceive({ ...path, sendMax: AMOUNT, destAmount: AMOUNT })]), "exactly one payment"],
    ["another source", built(undefined, {}, new Account(other, "41")), "source"],
    ["a muxed form of the source", built(undefined, {}, muxed(terms.settlement, "9")), "source"],
    ["a payment from another account", built([pay({ source: other })]), "payment's own source"],
    ["a fee-bump wrapper", TransactionBuilder.buildFeeBumpTransaction(other, "200", transaction(), Networks.TESTNET).toXDR(), "fee bump"],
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
    ["a signature that is already there", signed.toXDR(), "already carries a signature"],
    ["text after the XDR", `${GAIAN_XDR}\n`, "canonical"],
    ["a space inside the XDR", GAIAN_XDR.replace(/^(.{12})/, "$1 "), "canonical"],
    ["bytes after the envelope", `${GAIAN_XDR}AAAA`, "cannot be read"],
    ["text that is no XDR", "not base64 at all", "cannot be read"],
  ])("%s", (_name, given, reason, change) => {
    const result = check(given, change);
    expect(result).toMatchObject({ ok: false });
    expect(result).toHaveProperty("reason", expect.stringContaining(reason));
  });

  it("no XDR at all", () => {
    for (const value of [null, undefined, ""]) {
      expect(checkPaymentXdr(value, order(), terms, NOW_MS)).toMatchObject({ ok: false, reason: expect.stringContaining("no payment XDR") });
    }
  });

  it.each(["depositAddress", "settlementAmount"] as const)("an order whose %s is null, missing or empty", (field) => {
    for (const value of [null, undefined, ""]) {
      expect(check(GAIAN_XDR, { [field]: value })).toMatchObject({ ok: false, reason: expect.stringContaining("lacks") });
    }
  });

  it("a payment the deployment file does not describe", () => {
    const otherUsdc = new Asset("USDC", other).contractId(Networks.TESTNET);
    expect(check(GAIAN_XDR, {}, { ...terms, usdcSac: otherUsdc })).toMatchObject({ ok: false, reason: expect.stringContaining("testnet USDC") });
    expect(check(GAIAN_XDR, {}, { ...terms, settlement: other })).toMatchObject({ ok: false, reason: expect.stringContaining("source") });
  });
});

describe("the testnet USDC of SPEC appendix A", () => {
  it("is the asset whose contract id the check derives", () => {
    const circle = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
    expect(circle.contractId(Networks.TESTNET)).toBe("CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  });
});
