import { Asset, Keypair, Networks } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import type { ChainPort, SpendStatus, SpentEvent, TransactionEvents, TransferEvent } from "./chain.ts";
import { AMOUNT, makeWorld, ORDER_ID, SPEND_TX } from "./fixtures/world.ts";
import { checkSpend } from "./spend.ts";

const { terms, spendEvents } = makeWorld();
const order = { orderId: ORDER_ID, settlementAmount: AMOUNT };
const stranger = Keypair.random().publicKey();
const otherToken = new Asset("USDC", stranger).contractId(Networks.TESTNET);

function run(events: TransactionEvents, status: SpendStatus | null = "Pending", given: Parameters<typeof checkSpend>[3] = order, first: number | null = 7) {
  const chain = {
    transactionEvents: vi.fn<ChainPort["transactionEvents"]>(async () => events),
    spendByOrderRef: vi.fn<ChainPort["spendByOrderRef"]>(async () => first),
    spendStatus: vi.fn<ChainPort["spendStatus"]>(async () => status),
  };
  return { chain, result: checkSpend(chain, terms, SPEND_TX, given) };
}

const [spent] = spendEvents().spent;
const [first, ...rest] = spendEvents().transfers;
if (!spent || !first) throw new Error("the world has no spend");

/** The good spend with other `spent` events, or with other transfers. */
const withSpent = (...events: SpentEvent[]): TransactionEvents => ({ ...spendEvents(), spent: events });
const withTransfers = (...transfers: TransferEvent[]): TransactionEvents => ({ ...spendEvents(), transfers });
const shortShares = spent.shares.map((share, index) => (index === 0 ? { ...share, amount: share.amount - 1n } : share));

describe("checkSpend", () => {
  it("passes a spend of three shares that reached the settlement account, and names its id", async () => {
    const { chain, result } = run(spendEvents());
    expect(await result).toEqual({ ok: true, spendId: 7 });
    expect(chain.transactionEvents).toHaveBeenCalledWith(SPEND_TX);
    expect(chain.spendByOrderRef).toHaveBeenCalledWith(ORDER_ID);
    expect(chain.spendStatus).toHaveBeenCalledWith(7);
  });

  it.each<[string, number | null]>([
    ["an earlier spend", 6],
    ["no spend at all", null],
  ])("rejects a spend when the first spend with this order_ref is %s, not this one", async (_name, first) => {
    const { chain, result } = run(spendEvents(), "Pending", order, first);
    expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining("earlier spend carries this order_ref") });
    expect(chain.spendStatus).not.toHaveBeenCalled();
  });

  it("ignores what does not concern this order: other tokens, other receivers, other orders' spends", async () => {
    const events: TransactionEvents = {
      status: "SUCCESS",
      spent: [spent, { ...spent, spendId: 8, orderRef: "ord_2" }],
      transfers: [first, ...rest, { ...first, contractId: otherToken, amount: 5n }, { ...first, to: stranger, amount: 5n }],
    };
    expect(await run(events).result).toEqual({ ok: true, spendId: 7 });
  });

  it.each<[string, TransactionEvents, string]>([
    ["a failed transaction", { ...spendEvents(), status: "FAILED" }, "FAILED"],
    ["no spent event", withSpent(), "exactly one spent event"],
    ["a spent event for another order", withSpent({ ...spent, orderRef: "ord_2" }), "exactly one spent event"],
    ["a spent event of a look-alike contract", withSpent({ ...spent, contractId: otherToken }), "exactly one spent event"],
    ["two spent events for the order", withSpent(spent, { ...spent, spendId: 8 }), "exactly one spent event"],
    ["shares one stroop short", withSpent({ ...spent, shares: shortShares }), "shares"],
    ["shares one stroop over", withSpent({ ...spent, shares: [...spent.shares, { payer: stranger, amount: 1n, fair: 0n }] }), "shares"],
    ["transfers one stroop short", withTransfers({ ...first, amount: first.amount - 1n }, ...rest), "transfers"],
    ["one stroop more into settlement", withTransfers(first, ...rest, { ...first, from: stranger, amount: 1n }), "transfers"],
    ["a share that went to another account", withTransfers({ ...first, to: stranger }, ...rest), "transfers"],
    ["a share paid in another token", withTransfers({ ...first, contractId: otherToken }, ...rest), "transfers"],
    ["no transfer at all", withTransfers(), "transfers"],
  ])("rejects %s", async (_name, events, reason) => {
    const { chain, result } = run(events);
    expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
    expect(chain.spendStatus).not.toHaveBeenCalled();
  });

  it.each<[SpendStatus | null, string]>([
    ["Paid", "Paid"],
    ["Refunded", "Refunded"],
    [null, "unknown to the contract"],
  ])("rejects a spend whose status is %s", async (status, reason) => {
    expect(await run(spendEvents(), status).result).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
  });

  it.each([null, undefined, "", "9.87654321", "0", "-9.8765432", "9.8765433", "9.8765431"])(
    "rejects when the order's settlementAmount is %j",
    async (settlementAmount) => {
      const { result } = run(spendEvents(), "Pending", { orderId: ORDER_ID, settlementAmount });
      expect(await result).toMatchObject({ ok: false });
    },
  );

  const unknown: TransactionEvents = { status: "NOT_FOUND", spent: [], transfers: [] };

  it("reads again while the RPC does not know the transaction yet, and passes once it does", async () => {
    vi.useFakeTimers();
    // The first read is made as `run` starts the check.
    const { chain, result } = run(unknown);
    chain.transactionEvents.mockResolvedValueOnce(unknown).mockResolvedValue(spendEvents());
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ ok: true, spendId: 7 });
    expect(chain.transactionEvents).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it("rejects a transaction the RPC still does not know after 5 s", async () => {
    vi.useFakeTimers();
    const { chain, result } = run(unknown);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining("NOT_FOUND") });
    expect(chain.transactionEvents).toHaveBeenCalledTimes(6);
    expect(chain.spendStatus).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("rejects, and does not answer, when the chain cannot be read", async () => {
    const chain = {
      transactionEvents: vi.fn<ChainPort["transactionEvents"]>(async () => {
        throw new Error("RPC timeout");
      }),
      spendByOrderRef: vi.fn<ChainPort["spendByOrderRef"]>(async () => 7),
      spendStatus: vi.fn<ChainPort["spendStatus"]>(async () => "Pending"),
    };
    await expect(checkSpend(chain, terms, SPEND_TX, order)).rejects.toThrow("RPC timeout");
  });
});
