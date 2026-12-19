import { describe, expect, it, vi } from "vitest";
import { ALLOWED_METHODS, checkRpcRequest, proxyRpc } from "./index.ts";

const post = (body: string) => new Request("http://localhost/api/rpc", { method: "POST", body });

describe("rpc allow-list (INV-3)", () => {
  it("forwards read and simulate methods", () => {
    for (const method of ["getLatestLedger", "getLedgerEntries", "getEvents", "simulateTransaction"]) {
      expect(checkRpcRequest({ jsonrpc: "2.0", id: 1, method })).toMatchObject({ ok: true });
    }
  });

  it("never lists a write method", () => {
    expect(ALLOWED_METHODS.has("sendTransaction")).toBe(false);
    expect([...ALLOWED_METHODS].filter((method) => !/^(get|simulate)/.test(method))).toEqual([]);
  });

  it("rejects sendTransaction and unknown methods with 403", () => {
    for (const method of ["sendTransaction", "SendTransaction", "getLatestLedger ", "eth_call", ""]) {
      expect(checkRpcRequest({ jsonrpc: "2.0", id: "a", method })).toMatchObject({ ok: false, status: 403, id: "a" });
    }
  });

  it("rejects batches, even when every item is allowed", () => {
    const batch = [{ jsonrpc: "2.0", id: 1, method: "getHealth" }];
    expect(checkRpcRequest(batch)).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects malformed requests", () => {
    for (const body of [null, "getHealth", 7, {}, { jsonrpc: "1.0", id: 1, method: "getHealth" }, { jsonrpc: "2.0", method: "getHealth" }]) {
      expect(checkRpcRequest(body)).toMatchObject({ ok: false, status: 400 });
    }
  });

  it("forwards only the JSON-RPC fields", () => {
    const check = checkRpcRequest({ jsonrpc: "2.0", id: 1, method: "getHealth", params: { a: 1 }, extra: true });
    expect(check).toEqual({ ok: true, request: { jsonrpc: "2.0", id: 1, method: "getHealth", params: { a: 1 } } });
  });
});

describe("proxyRpc", () => {
  it("passes an allowed call upstream and returns the upstream answer", async () => {
    const send = vi.fn(async () => ({ jsonrpc: "2.0", id: 5, result: { sequence: 42 } }));
    const response = await proxyRpc(post('{"jsonrpc":"2.0","id":5,"method":"getLatestLedger"}'), send);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 5, result: { sequence: 42 } });
    expect(send).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 5, method: "getLatestLedger" });
  });

  it("does not call upstream for sendTransaction, a batch or broken JSON", async () => {
    const send = vi.fn();
    const blocked = await proxyRpc(post('{"jsonrpc":"2.0","id":1,"method":"sendTransaction","params":{}}'), send);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ id: 1, error: { code: -32601 } });
    expect((await proxyRpc(post('[{"jsonrpc":"2.0","id":1,"method":"sendTransaction"}]'), send)).status).toBe(400);
    expect((await proxyRpc(post("{nope"), send)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("answers 502 with a JSON-RPC error when upstream fails", async () => {
    const send = vi.fn(async () => {
      throw new Error("RPC answered HTTP 503");
    });
    const response = await proxyRpc(post('{"jsonrpc":"2.0","id":9,"method":"getHealth"}'), send);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ id: 9, error: { code: -32603 } });
  });
});
