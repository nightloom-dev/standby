import type { Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { payStatusResponseSchema } from "../../../packages/api/src/index.ts";
import { GaianError, type Order, type OrderStatus } from "../gaian/index.ts";
import { makeDeps, makeWorld, NOW_S, ORDER_ID, read, sealed, SETTLE_TX } from "./fixtures/world.ts";
import { createPayout } from "./index.ts";

const world = makeWorld();
const GAIAN_TX = world.transaction(); // valid until NOW_S + 300
const HASH = Buffer.from(GAIAN_TX.hash()).toString("hex");
const OTHER_TX = "9b".repeat(32);
// Past its maxTime by more than the 60 s margin: it can no longer land.
const DEAD_TX = world.transaction(undefined, { timebounds: { minTime: 0, maxTime: NOW_S - 61 } });

/** The flow after a spend and a landed payment, with the Gaian order as given; the poll carries `transaction` as `xdr`, or no `xdr` for null. */
function setup(order: Partial<Order> = {}, transaction: Transaction | null = GAIAN_TX) {
  const deps = makeDeps(world);
  deps.gaian.order.mockResolvedValue(world.order(order));
  deps.payments.status.mockResolvedValue("SUCCESS");
  const pay = createPayout(deps);
  return { ...deps, poll: async () => read(world, await pay.status(ORDER_ID, transaction ? { xdr: sealed(world, transaction.toXDR()) } : {})) };
}
/** One poll with the order, the XDR and the RPC's answer as given: nothing is settled, the outcome stays pending. */
async function expectPending(order: Partial<Order>, transaction: Transaction | null, onChain: "SUCCESS" | "NOT_FOUND" | "FAILED") {
  const flow = setup(order, transaction);
  flow.payments.status.mockResolvedValue(onChain);
  expect((await flow.poll()).body).toMatchObject({ outcome: "pending", spendId: 7, paymentTxHash: null, settleTxHash: null });
  expect(flow.chain.settle).not.toHaveBeenCalled();
}
const completed = { status: 10, statusLabel: "completed" } as const;
const CLOSED = [
  [20, "failed"],
  [21, "cancelled"],
  [22, "expired"],
] as const satisfies [OrderStatus, string][];
const failure = (status: number, code: string) => ({ status, body: { error: { code, message: expect.any(String) } } });

describe("GET /api/pay/:orderId", () => {
  it("is pending with no spend id while no spend exists for the order", async () => {
    const flow = setup();
    flow.chain.spendByOrderRef.mockResolvedValue(null);
    flow.payments.status.mockResolvedValue("NOT_FOUND");
    const { status, body } = await flow.poll();
    expect(status).toBe(200);
    expect(payStatusResponseSchema.parse(body)).toEqual({
      status: 1,
      statusLabel: "awaiting_deposit",
      outcome: "pending",
      spendId: null,
      paymentTxHash: null,
      settleTxHash: null,
    });
    expect(flow.chain.spendByOrderRef).toHaveBeenCalledWith(ORDER_ID);
    expect(flow.chain.settle).not.toHaveBeenCalled();
  });

  it("settles a pending spend as paid when our payment landed and Gaian says completed (AC-08)", async () => {
    const flow = setup(completed);
    const { body } = await flow.poll();
    expect(payStatusResponseSchema.parse(body)).toEqual({
      status: 10,
      statusLabel: "completed",
      outcome: "paid",
      spendId: 7,
      paymentTxHash: HASH,
      settleTxHash: SETTLE_TX,
    });
    expect(flow.chain.settle).toHaveBeenCalledExactlyOnceWith(7, true);
    expect(flow.payments.status).toHaveBeenCalledWith(HASH);
  });

  it("does not settle as paid while our payment is in no ledger, and logs it", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [transaction, onChain] of [[GAIAN_TX, "NOT_FOUND"], [GAIAN_TX, "FAILED"], [null, "SUCCESS"]] as const) {
      await expectPending(completed, transaction, onChain);
    }
    expect(warned).toHaveBeenCalledTimes(3);
    warned.mockRestore();
  });

  it("settles as paid when GET order rounds settlementAmount to 6 decimals", async () => {
    const flow = setup({ ...completed, settlementAmount: "9.876543" });
    expect((await flow.poll()).body).toMatchObject({ outcome: "paid", paymentTxHash: HASH, settleTxHash: SETTLE_TX });
    expect(flow.chain.settle).toHaveBeenCalledExactlyOnceWith(7, true);
  });

  it("without an xdr (the line screen) settles nothing, and still reports a settled spend from the chain", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = setup(completed, null);
    expect((await pending.poll()).body).toMatchObject({ outcome: "pending", spendId: 7, paymentTxHash: null, settleTxHash: null });
    expect(pending.payments.status).not.toHaveBeenCalled();
    expect(pending.chain.settle).not.toHaveBeenCalled();
    warned.mockRestore();
    const paid = setup(completed, null);
    paid.chain.spendStatus.mockResolvedValue("Paid");
    expect((await paid.poll()).body).toMatchObject({ outcome: "paid", spendId: 7, settleTxHash: SETTLE_TX });
    expect(paid.chain.settle).not.toHaveBeenCalled();
  });

  it("answers BAD_REQUEST for an empty xdr, before any call", async () => {
    const flow = setup();
    const pay = createPayout(flow);
    expect(await read(world, await pay.status(ORDER_ID, { xdr: "" }))).toEqual(failure(400, "BAD_REQUEST"));
    expect(flow.gaian.order).not.toHaveBeenCalled();
  });

  it.each(CLOSED)("refunds a pending spend on %d %s once our payment cannot land (AC-10)", async (status, statusLabel) => {
    for (const onChain of ["NOT_FOUND", "FAILED"] as const) {
      const flow = setup({ status, statusLabel }, DEAD_TX);
      flow.payments.status.mockResolvedValue(onChain);
      expect((await flow.poll()).body).toMatchObject({ status, statusLabel, outcome: "refunded", spendId: 7, paymentTxHash: null, settleTxHash: SETTLE_TX });
      expect(flow.chain.settle).toHaveBeenCalledExactlyOnceWith(7, false);
    }
  });

  it.each(CLOSED)("does not refund on %d %s while our payment can still land", async (status, statusLabel) => {
    // Until maxTime + 60 s a signed payment may still be on its way (a send that timed out).
    const edge = world.transaction(undefined, { timebounds: { minTime: 0, maxTime: NOW_S - 60 } });
    for (const [transaction, onChain] of [[GAIAN_TX, "NOT_FOUND"], [GAIAN_TX, "FAILED"], [edge, "NOT_FOUND"]] as const) {
      await expectPending({ status, statusLabel }, transaction, onChain);
    }
  });

  it("advances the refund when our payment landed and Gaian failed the payout (Day-1 check 1c)", async () => {
    // Gaian keeps the USDC of a failed payout: settle(false) pays each share back from settlement.
    for (const transaction of [GAIAN_TX, DEAD_TX]) {
      const flow = setup({ status: 20, statusLabel: "failed" }, transaction);
      const { body } = await flow.poll();
      expect(payStatusResponseSchema.parse(body)).toEqual({
        status: 20,
        statusLabel: "failed",
        outcome: "refunded",
        spendId: 7,
        paymentTxHash: Buffer.from(transaction.hash()).toString("hex"),
        settleTxHash: SETTLE_TX,
      });
      expect(flow.chain.settle).toHaveBeenCalledExactlyOnceWith(7, false);
    }
    const parallel = setup({ status: 20, statusLabel: null });
    parallel.chain.settle.mockResolvedValue({ ok: false, error: "AlreadySettled" });
    parallel.chain.spendStatus.mockResolvedValueOnce("Pending").mockResolvedValueOnce("Refunded");
    parallel.chain.settleTxHash.mockResolvedValue(OTHER_TX);
    expect((await parallel.poll()).body).toMatchObject({ statusLabel: "failed", outcome: "refunded", paymentTxHash: HASH, settleTxHash: OTHER_TX });
  });

  it("treats an xdr /api/pay/order did not seal for this order as no xdr: review, no refund", async () => {
    // A dead look-alike would make "our payment cannot land" true and refund payers whose payment landed.
    for (const xdr of [DEAD_TX.toXDR(), sealed(world, DEAD_TX.toXDR(), "ord_other")]) {
      const deps = makeDeps(world);
      deps.gaian.order.mockResolvedValue(world.order({ status: 22, statusLabel: "expired" }));
      deps.payments.status.mockResolvedValue("NOT_FOUND");
      const { body } = await read(world, await createPayout(deps).status(ORDER_ID, { xdr }));
      expect(body).toMatchObject({ outcome: "review", paymentTxHash: null, settleTxHash: null });
      expect(deps.chain.settle).not.toHaveBeenCalled();
    }
  });

  it("does not advance a refund when the failure's code and label disagree", async () => {
    for (const disagreeing of [{ status: 21, statusLabel: "failed" }, { status: 20, statusLabel: "cancelled" }] as const) {
      const flow = setup(disagreeing);
      expect((await flow.poll()).body).toMatchObject({ outcome: "review", paymentTxHash: HASH, settleTxHash: null });
      expect(flow.chain.settle).not.toHaveBeenCalled();
    }
  });

  it.each(CLOSED.slice(1))("answers review, and never refunds, when our payment landed but Gaian says %d %s", async (status, statusLabel) => {
    for (const transaction of [GAIAN_TX, DEAD_TX]) {
      const flow = setup({ status, statusLabel }, transaction);
      const { body } = await flow.poll();
      expect(payStatusResponseSchema.parse(body)).toEqual({
        status,
        statusLabel,
        outcome: "review",
        spendId: 7,
        paymentTxHash: Buffer.from(transaction.hash()).toString("hex"),
        settleTxHash: null,
      });
      expect(flow.chain.settle).not.toHaveBeenCalled();
    }
  });

  it.each(CLOSED)("answers review, and refunds nothing, on %d %s without an XDR that passes the checks", async (status, statusLabel) => {
    // Without the order's XDR the server cannot tell whether our payment landed or can still land.
    const stray = world.transaction([world.pay({ amount: "9.8765433" })]);
    for (const [order, transaction] of [[{}, null], [{ depositAddress: world.payers[0] }, DEAD_TX], [{}, stray]] as const) {
      const flow = setup({ status, statusLabel, ...order }, transaction);
      expect((await flow.poll()).body).toMatchObject({ outcome: "review", spendId: 7, paymentTxHash: null, settleTxHash: null });
      expect(flow.chain.settle).not.toHaveBeenCalled();
    }
  });

  it.each(["pending", "awaiting_deposit", "payment_received", "queued", "processing", "unknown", "a_new_label", "constructor"])(
    "does nothing on the label %s: the outcome stays pending",
    async (statusLabel) => {
      const flow = setup({ statusLabel }, DEAD_TX);
      flow.payments.status.mockResolvedValue("NOT_FOUND");
      expect((await flow.poll()).body).toMatchObject({ statusLabel, outcome: "pending", spendId: 7, settleTxHash: null });
      expect(flow.chain.settle).not.toHaveBeenCalled();
      expect(flow.chain.settleTxHash).not.toHaveBeenCalled();
    },
  );

  it("settles only when Gaian's code and label agree, taking the code's documented label when Gaian sends none", async () => {
    for (const disagreeing of [{ status: 10, statusLabel: "processing" }, { status: 0, statusLabel: "completed" }, { status: 1, statusLabel: "failed" }] as const) {
      const flow = setup(disagreeing, DEAD_TX);
      expect((await flow.poll()).body).toMatchObject({ ...disagreeing, outcome: "pending" });
      expect(flow.chain.settle).not.toHaveBeenCalled();
    }
    const bare = setup({ status: 20, statusLabel: null }, DEAD_TX);
    bare.payments.status.mockResolvedValue("NOT_FOUND");
    expect((await bare.poll()).body).toMatchObject({ status: 20, statusLabel: "failed", outcome: "refunded" });
  });

  it("counts AlreadySettled from a parallel poll as success and reads the status again", async () => {
    const flow = setup(completed);
    flow.chain.settle.mockResolvedValue({ ok: false, error: "AlreadySettled" });
    flow.chain.spendStatus.mockResolvedValueOnce("Pending").mockResolvedValueOnce("Paid");
    flow.chain.settleTxHash.mockResolvedValue(OTHER_TX);
    const answer = await flow.poll();
    expect(answer).toMatchObject({ status: 200, body: { outcome: "paid", spendId: 7, settleTxHash: OTHER_TX } });
    expect(flow.chain.spendStatus).toHaveBeenCalledTimes(2);
    expect(flow.chain.settleTxHash).toHaveBeenCalledWith(7);
  });

  it("reports what the chain says when the parallel poll refunded", async () => {
    const flow = setup({ status: 20, statusLabel: "failed" }, DEAD_TX);
    flow.payments.status.mockResolvedValue("NOT_FOUND");
    flow.chain.settle.mockResolvedValue({ ok: false, error: "AlreadySettled" });
    flow.chain.spendStatus.mockResolvedValueOnce("Pending").mockResolvedValueOnce("Refunded");
    expect((await flow.poll()).body).toMatchObject({ outcome: "refunded", settleTxHash: SETTLE_TX });
  });

  it.each([
    ["Paid", "paid"],
    ["Refunded", "refunded"],
  ] as const)("keeps nothing between polls: a spend that is %s is reported from the chain and not settled again", async (onChain, outcome) => {
    const flow = setup(completed);
    flow.chain.spendStatus.mockResolvedValue(onChain);
    expect((await flow.poll()).body).toMatchObject({ outcome, settleTxHash: SETTLE_TX });
    expect(flow.chain.settle).not.toHaveBeenCalled();

    flow.chain.settleTxHash.mockResolvedValue(null); // the RPC no longer serves the event
    expect((await flow.poll()).body).toMatchObject({ outcome, settleTxHash: null });
  });

  it("answers UPSTREAM when settle fails, and settles on the next poll", async () => {
    const flow = setup(completed);
    flow.chain.settle.mockRejectedValueOnce(new Error("RPC timeout")).mockResolvedValueOnce({ ok: false, error: "NotFound" });
    expect(await flow.poll()).toEqual(failure(502, "UPSTREAM"));
    expect(await flow.poll()).toEqual(failure(502, "UPSTREAM"));
    expect((await flow.poll()).body).toMatchObject({ outcome: "paid", settleTxHash: SETTLE_TX });
    expect(flow.chain.settle).toHaveBeenCalledTimes(3);
  });

  it("answers UPSTREAM when the chain or the RPC cannot be read", async () => {
    const cases: ((flow: ReturnType<typeof setup>) => unknown)[] = [
      ({ chain }) => chain.spendByOrderRef.mockRejectedValue(new Error("RPC timeout")),
      ({ chain }) => chain.spendStatus.mockRejectedValue(new Error("RPC timeout")),
      ({ chain }) => chain.spendStatus.mockResolvedValue(null), // an event without its spend
      ({ chain }) => chain.spendStatus.mockResolvedValue("Paid") && chain.settleTxHash.mockRejectedValue(new Error("RPC timeout")),
      ({ payments }) => payments.status.mockRejectedValue(new Error("RPC answered HTTP 503")),
    ];
    for (const arrange of cases) {
      const flow = setup(completed);
      arrange(flow);
      expect(await flow.poll()).toEqual(failure(502, "UPSTREAM"));
    }
  });

  it("answers NOT_FOUND for an order Gaian does not know and UPSTREAM when Gaian fails", async () => {
    const unknown = setup();
    unknown.gaian.order.mockRejectedValue(new GaianError(404, "Order not found"));
    expect(await unknown.poll()).toEqual(failure(404, "NOT_FOUND"));
    expect(unknown.chain.spendByOrderRef).not.toHaveBeenCalled();
    const down = setup();
    down.gaian.order.mockRejectedValue(new GaianError(503, "Gaian answered HTTP 503: an empty body"));
    expect(await down.poll()).toEqual(failure(502, "UPSTREAM"));
    const malformed = setup();
    malformed.gaian.order.mockRejectedValue(new GaianError(400, "A Gaian id must be 1 to 128 of A-Z", "BAD_REQUEST"));
    expect(await malformed.poll()).toEqual(failure(400, "BAD_REQUEST"));
  });

  it("names the payment only when Gaian's own transaction succeeded on-chain", async () => {
    for (const onChain of ["NOT_FOUND", "FAILED"] as const) {
      const flow = setup();
      flow.payments.status.mockResolvedValue(onChain);
      expect((await flow.poll()).body).toMatchObject({ paymentTxHash: null });
    }
    // An order without its XDR, or with one the key would never sign: there is no hash to look for.
    const stray = world.transaction([world.pay({ amount: "9.8765433" })]);
    for (const transaction of [null, stray]) {
      const flow = setup({}, transaction);
      expect((await flow.poll()).body).toMatchObject({ paymentTxHash: null, outcome: "pending", spendId: 7 });
      expect(flow.payments.status).not.toHaveBeenCalled();
    }
  });
});
