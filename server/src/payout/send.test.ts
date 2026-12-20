import { Keypair, Networks, Transaction, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { paySendResponseSchema } from "../../../packages/api/src/index.ts";
import { GaianError, type Order, type OrderStatus } from "../gaian/index.ts";
import { makeDeps, makeWorld, NOW_S, ORDER_ID, read, SPEND_TX } from "./fixtures/world.ts";
import { createPayout, createSettlementSigner, type PayoutDeps } from "./index.ts";

const world = makeWorld();
const SEND = { orderId: ORDER_ID, spendTxHash: SPEND_TX };
const GAIAN_TX = world.transaction();
const HASH = Buffer.from(GAIAN_TX.hash()).toString("hex");

function setup(change: Partial<PayoutDeps> = {}, order: Order = world.order(GAIAN_TX.toXDR())) {
  const deps = makeDeps(world);
  deps.gaian.order.mockResolvedValue(order);
  const pay = createPayout({ ...deps, ...change });
  return { ...deps, send: async (body: unknown = SEND) => read(world, await pay.send(body)) };
}
const failure = (status: number, code: string) => ({ status, body: { error: { code, message: expect.any(String) } } });
const firstCall = (mock: { mock: { invocationCallOrder: number[] } }): number => mock.mock.invocationCallOrder[0] ?? Number.NaN;

/** Nothing was signed: a signature only ever leaves the module inside `submit`. Gaian heard of no payment. */
function expectNothingSigned({ payments, gaian }: ReturnType<typeof setup>) {
  expect(payments.submit).not.toHaveBeenCalled();
  expect(gaian.verifyOrder).not.toHaveBeenCalled();
}

describe("POST /api/pay/send", () => {
  it("checks the spend, signs Gaian's transaction unchanged, submits it and asks Gaian to verify", async () => {
    const flow = setup();
    const { gaian, chain, payments } = flow;
    const { status, body } = await flow.send();
    expect(status).toBe(200);
    expect(paySendResponseSchema.parse(body)).toEqual({ paymentTxHash: HASH, verify: { status: 1 } });

    // Step 5 in its order: order, (XDR) landed already?, spend, first spend for the order, still pending, submit, verify.
    const calls = [gaian.order, payments.status, chain.transactionEvents, chain.spendByOrderRef, chain.spendStatus, payments.submit, gaian.verifyOrder];
    const order = calls.map(firstCall);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(gaian.order).toHaveBeenCalledWith(ORDER_ID);
    expect(chain.transactionEvents).toHaveBeenCalledWith(SPEND_TX);
    expect(payments.status).toHaveBeenCalledWith(HASH);
    expect(gaian.verifyOrder).toHaveBeenCalledWith(ORDER_ID, HASH);

    // What went to the network: Gaian's bytes plus the settlement account's signature.
    const [signedXdr, submittedHash] = payments.submit.mock.calls[0] ?? [];
    expect(submittedHash).toBe(HASH);
    const sent = xdr.TransactionEnvelope.fromXdr(signedXdr ?? "", "base64");
    const given = xdr.TransactionEnvelope.fromXdr(GAIAN_TX.toXDR(), "base64");
    if (sent.type !== "envelopeTypeTx" || given.type !== "envelopeTypeTx") throw new Error("not a plain transaction");
    expect(sent.v1.tx.toXdr("base64")).toBe(given.v1.tx.toXdr("base64"));
    expect(sent.v1.signatures).toHaveLength(1);
    const signature = sent.v1.signatures[0]?.signature;
    expect(signature && world.settlement.verify(new Transaction(GAIAN_TX.toXDR(), Networks.TESTNET).hash(), signature)).toBe(true);
  });

  it("answers NOT_FOUND for an order Gaian does not know, and reads no chain", async () => {
    const flow = setup();
    flow.gaian.order.mockRejectedValue(new GaianError(404, "Order not found", "NOT_FOUND"));
    expect(await flow.send()).toEqual(failure(404, "NOT_FOUND"));
    expect(flow.chain.transactionEvents).not.toHaveBeenCalled();
    expectNothingSigned(flow);
  });

  it("answers SPEND_MISMATCH, and signs nothing, when the spend is not this order's pending spend", async () => {
    const good = world.spendEvents();
    const [spent] = good.spent;
    const [transfer, ...rest] = good.transfers;
    if (!spent || !transfer) throw new Error("the world has no spend");
    const cases: ((flow: ReturnType<typeof setup>) => unknown)[] = [
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, status: "FAILED" }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ status: "NOT_FOUND", spent: [], transfers: [] }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, spent: [{ ...spent, orderRef: "ord_2" }] }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, spent: [{ ...spent, contractId: world.terms.usdcSac }] }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, spent: [{ ...spent, shares: spent.shares.slice(1) }] }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, transfers: [{ ...transfer, amount: transfer.amount - 1n }, ...rest] }),
      ({ chain }) => chain.transactionEvents.mockResolvedValue({ ...good, transfers: [{ ...transfer, to: world.deposit }, ...rest] }),
      ({ chain }) => chain.spendStatus.mockResolvedValue("Paid"),
      ({ chain }) => chain.spendStatus.mockResolvedValue("Refunded"),
      ({ chain }) => chain.spendStatus.mockResolvedValue(null),
      // Not the spend the status route settles: an earlier spend carries the same order_ref.
      ({ chain }) => chain.spendByOrderRef.mockResolvedValue(6),
    ];
    // Fake timers: a transaction the RPC does not know is read again for a few seconds.
    vi.useFakeTimers();
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const arrange of cases) {
      const flow = setup();
      arrange(flow);
      const answer = flow.send();
      await vi.runAllTimersAsync();
      expect(await answer).toEqual(failure(409, "SPEND_MISMATCH"));
      expectNothingSigned(flow);
    }
    // The log names the order, the spend transaction and the check that refused it.
    expect(log).toHaveBeenCalledTimes(cases.length);
    expect(log).toHaveBeenCalledWith(`payout: order ${ORDER_ID}, spend ${SPEND_TX} refused: the spend transaction is FAILED, not SUCCESS`);
    log.mockRestore();
    vi.useRealTimers();
  });

  it("answers XDR_MISMATCH, and signs nothing, when Gaian's transaction is not this order's payment", async () => {
    const stranger = Keypair.random().publicKey();
    const orders = [
      world.order(world.transaction([world.pay({ destination: stranger })]).toXDR()),
      world.order(world.transaction([world.pay({ amount: "9.8765433" })]).toXDR()),
      world.order(world.transaction([world.pay(), world.pay({ destination: stranger })]).toXDR()),
      world.order(undefined, { memo: null }),
      world.order(undefined, { encodedTransaction: null }),
      world.order(undefined, { tokenAddress: `USDC:${stranger}` }),
    ];
    for (const order of orders) {
      const flow = setup({}, order);
      expect(await flow.send()).toEqual(failure(409, "XDR_MISMATCH"));
      expect(flow.payments.status).not.toHaveBeenCalled();
      expectNothingSigned(flow);
    }
  });

  it("checks the spend before the XDR", async () => {
    const flow = setup({}, world.order(undefined, { memo: null }));
    flow.chain.spendStatus.mockResolvedValue("Paid");
    expect(await flow.send()).toEqual(failure(409, "SPEND_MISMATCH"));
  });

  it("is safe to repeat: a payment that already landed is not signed again and goes on to verify", async () => {
    const flow = setup();
    expect((await flow.send()).status).toBe(200);
    flow.payments.status.mockResolvedValue("SUCCESS");
    expect(await flow.send()).toEqual({ status: 200, body: { paymentTxHash: HASH, verify: { status: 1 } } });
    expect(flow.payments.submit).toHaveBeenCalledTimes(1);
    expect(flow.gaian.verifyOrder).toHaveBeenCalledTimes(2);
  });

  it("answers a repeat after the spend was settled with the landed payment, reading no spend and signing nothing", async () => {
    const flow = setup({}, world.order(GAIAN_TX.toXDR(), { status: 10, statusLabel: "completed" }));
    flow.payments.status.mockResolvedValue("SUCCESS");
    flow.chain.spendStatus.mockResolvedValue("Paid");
    expect(await flow.send()).toEqual({ status: 200, body: { paymentTxHash: HASH, verify: { status: 1 } } });
    expect(flow.chain.transactionEvents).not.toHaveBeenCalled();
    expect(flow.payments.submit).not.toHaveBeenCalled();
  });

  it("still verifies a landed payment after Gaian's transaction expired and the order completed", async () => {
    const expired = world.transaction(undefined, { timebounds: { minTime: 0, maxTime: NOW_S - 60 } });
    const flow = setup({}, world.order(expired.toXDR(), { status: 10, statusLabel: "completed" }));
    flow.payments.status.mockResolvedValue("SUCCESS");
    expect(await flow.send()).toMatchObject({ status: 200, body: { paymentTxHash: Buffer.from(expired.hash()).toString("hex") } });
    expect(flow.payments.submit).not.toHaveBeenCalled();
  });

  it("signs nothing for a transaction that expired", async () => {
    const expired = world.transaction(undefined, { timebounds: { minTime: 0, maxTime: NOW_S } });
    const late = setup({}, world.order(expired.toXDR()));
    expect(await late.send()).toEqual(failure(409, "XDR_MISMATCH"));
    expectNothingSigned(late);
  });

  it.each<[OrderStatus, string | null]>([
    [0, "pending"],
    [1, "awaiting_deposit"],
    [0, "awaiting_deposit"], // Gaian's own sample order
    [1, null],
  ])("signs for an order Gaian still waits on: %d %s", async (status, statusLabel) => {
    const flow = setup({}, world.order(GAIAN_TX.toXDR(), { status, statusLabel }));
    expect((await flow.send()).status).toBe(200);
    expect(flow.payments.submit).toHaveBeenCalledTimes(1);
  });

  it.each<[OrderStatus, string | null]>([
    [10, "completed"],
    [20, "failed"],
    [21, "cancelled"],
    [22, "expired"],
    [22, null],
    [2, "payment_received"],
    [3, "queued"],
    [4, "processing"],
    [99, "unknown"],
    [99, null],
    [1, "a_new_label"],
    [1, "processing"], // an open code with a closed label
    [10, "awaiting_deposit"], // a closed code with an open label
  ])("answers CONFLICT, and signs nothing, for any other order state: %d %s", async (status, statusLabel) => {
    const flow = setup({}, world.order(GAIAN_TX.toXDR(), { status, statusLabel }));
    expect(await flow.send()).toEqual(failure(409, "CONFLICT"));
    expectNothingSigned(flow);
  });

  it("answers UPSTREAM, and does not call verify, when the payment failed or did not land", async () => {
    const cases: ((flow: ReturnType<typeof setup>) => unknown)[] = [
      ({ payments }) => payments.status.mockResolvedValue("FAILED"),
      ({ payments }) => payments.submit.mockResolvedValue("FAILED"),
      ({ payments }) => payments.submit.mockRejectedValue(new Error("the network refused the payment (txBadSeq)")),
      ({ payments }) => payments.status.mockRejectedValue(new Error("RPC answered HTTP 503")),
      ({ chain }) => chain.transactionEvents.mockRejectedValue(new Error("RPC timeout")),
    ];
    for (const arrange of cases) {
      const flow = setup();
      arrange(flow);
      expect(await flow.send()).toEqual(failure(502, "UPSTREAM"));
      expect(flow.gaian.verifyOrder).not.toHaveBeenCalled();
    }
  });

  it("passes on Gaian's verify status, and answers UPSTREAM when verify itself fails", async () => {
    for (const status of [0, 2] as const) {
      const flow = setup();
      flow.gaian.verifyOrder.mockResolvedValue({ status, reasonCode: "ORDER_EXPIRED" });
      expect(await flow.send()).toEqual({ status: 200, body: { paymentTxHash: HASH, verify: { status } } });
    }
    const flow = setup();
    flow.gaian.verifyOrder.mockRejectedValue(new GaianError(0, "Gaian did not answer within 10 s"));
    expect(await flow.send()).toEqual(failure(502, "UPSTREAM"));
  });

  it("refuses to sign without the settlement key or with another account's key, and names no secret", async () => {
    const stranger = Keypair.random();
    for (const secret of [undefined, "", "not-a-seed", stranger.secret()]) {
      const flow = setup({ sign: createSettlementSigner(secret) });
      const answer = await flow.send();
      expect(answer).toEqual(failure(500, "INTERNAL"));
      expect(JSON.stringify(answer)).not.toContain(stranger.secret());
      expectNothingSigned(flow);
    }
  });

  it("signs nothing when the deployment file names another settlement account", async () => {
    // The spend's transfers went to the account of the key, which is no longer "the" settlement account.
    const moved = setup({ deployment: async () => ({ ...world.terms, settlement: Keypair.random().publicKey() }) });
    expect(await moved.send()).toEqual(failure(409, "SPEND_MISMATCH"));
    expectNothingSigned(moved);
  });

  it("answers BAD_REQUEST for a body outside the schema, before any call", async () => {
    for (const body of [null, "text", {}, { orderId: ORDER_ID }, { ...SEND, spendTxHash: SPEND_TX.toUpperCase() }, { ...SEND, spendTxHash: "5e" }, { ...SEND, orderId: "" }]) {
      const flow = setup();
      expect(await flow.send(body)).toEqual(failure(400, "BAD_REQUEST"));
      expect(flow.gaian.order).not.toHaveBeenCalled();
    }
  });
});
