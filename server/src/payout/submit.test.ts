import { describe, expect, it, vi } from "vitest";
import type { RpcSend } from "../rpc-proxy/index.ts";
import { createPaymentRpc } from "./submit.ts";

const HASH = "c3".repeat(32);
const ENVELOPE = "AAAA-signed-envelope";
// txBAD_SEQ: the transaction result an RPC returns when the sequence number is already used.
const BAD_SEQ = "AAAAAAAAAGT////7AAAAAA==";

/** An RPC that answers each method from its list, repeating the last entry, and records the calls. */
function fake(answers: { sendTransaction?: unknown[]; getTransaction?: unknown[] }) {
  const calls: { method: string; params: unknown }[] = [];
  const left = { sendTransaction: [...(answers.sendTransaction ?? [])], getTransaction: [...(answers.getTransaction ?? [])] };
  const rpc: RpcSend = async ({ method, params }) => {
    calls.push({ method, params });
    const queue = left[method as keyof typeof left];
    const result = queue.length > 1 ? queue.shift() : queue[0];
    if (result instanceof Error) throw result;
    return typeof result === "string" ? { jsonrpc: "2.0", id: 1, result: { status: result } } : result;
  };
  const sleep = vi.fn(async () => {});
  return { payments: createPaymentRpc(rpc, sleep), calls, sleep, methods: () => calls.map((call) => call.method) };
}

describe("createPaymentRpc", () => {
  it("status asks getTransaction by hash", async () => {
    const { payments, calls } = fake({ getTransaction: ["SUCCESS"] });
    expect(await payments.status(HASH)).toBe("SUCCESS");
    expect(calls).toEqual([{ method: "getTransaction", params: { hash: HASH } }]);
  });

  it("submit sends the envelope unchanged, then polls until the transaction is in a ledger", async () => {
    const { payments, calls, sleep } = fake({ sendTransaction: ["PENDING"], getTransaction: ["NOT_FOUND", "NOT_FOUND", "SUCCESS"] });
    expect(await payments.submit(ENVELOPE, HASH)).toBe("SUCCESS");
    expect(calls[0]).toEqual({ method: "sendTransaction", params: { transaction: ENVELOPE } });
    expect(calls.slice(1)).toEqual(Array(3).fill({ method: "getTransaction", params: { hash: HASH } }));
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("submit reports a transaction that failed in its ledger", async () => {
    const { payments } = fake({ sendTransaction: ["PENDING"], getTransaction: ["FAILED"] });
    expect(await payments.submit(ENVELOPE, HASH)).toBe("FAILED");
  });

  it("submit waits for a transaction the RPC already has in its queue", async () => {
    const { payments } = fake({ sendTransaction: ["DUPLICATE"], getTransaction: ["NOT_FOUND", "SUCCESS"] });
    expect(await payments.submit(ENVELOPE, HASH)).toBe("SUCCESS");
  });

  it("submit treats a refusal as success when the same transaction landed a moment ago", async () => {
    const refused = { result: { status: "ERROR", errorResultXdr: BAD_SEQ } };
    const { payments, methods, sleep } = fake({ sendTransaction: [refused], getTransaction: ["SUCCESS"] });
    expect(await payments.submit(ENVELOPE, HASH)).toBe("SUCCESS");
    expect(methods()).toEqual(["sendTransaction", "getTransaction"]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("submit rejects a refused transaction with the network's result code", async () => {
    const refused = { result: { status: "ERROR", errorResultXdr: BAD_SEQ } };
    await expect(fake({ sendTransaction: [refused], getTransaction: ["NOT_FOUND"] }).payments.submit(ENVELOPE, HASH)).rejects.toThrow("txBadSeq");
    const bare = { result: { status: "ERROR" } };
    await expect(fake({ sendTransaction: [bare], getTransaction: ["NOT_FOUND"] }).payments.submit(ENVELOPE, HASH)).rejects.toThrow("no result code");
  });

  it("submit rejects when the RPC is busy, without polling", async () => {
    const { payments, methods } = fake({ sendTransaction: ["TRY_AGAIN_LATER"] });
    await expect(payments.submit(ENVELOPE, HASH)).rejects.toThrow("busy");
    expect(methods()).toEqual(["sendTransaction"]);
  });

  it("submit gives up after eight polls of one second", async () => {
    const { payments, methods, sleep } = fake({ sendTransaction: ["PENDING"], getTransaction: ["NOT_FOUND"] });
    await expect(payments.submit(ENVELOPE, HASH)).rejects.toThrow("in no ledger after 8 s");
    expect(methods().filter((method) => method === "getTransaction")).toHaveLength(8);
    expect(sleep).toHaveBeenCalledWith(1_000);
  });

  it("rejects on a JSON-RPC error, an unknown status and a transport failure", async () => {
    const rpcError = { jsonrpc: "2.0", id: 1, error: { code: -32603, message: "internal" } };
    await expect(fake({ getTransaction: [rpcError] }).payments.status(HASH)).rejects.toThrow("getTransaction gave no usable result");
    await expect(fake({ sendTransaction: ["ACCEPTED"] }).payments.submit(ENVELOPE, HASH)).rejects.toThrow("sendTransaction gave no usable result");
    await expect(fake({ sendTransaction: [new Error("RPC answered HTTP 503")] }).payments.submit(ENVELOPE, HASH)).rejects.toThrow("HTTP 503");
    await expect(fake({ sendTransaction: ["PENDING"], getTransaction: [new Error("timeout")] }).payments.submit(ENVELOPE, HASH)).rejects.toThrow("timeout");
  });
});
