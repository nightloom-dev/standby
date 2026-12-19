import { describe, expect, it, vi } from "vitest";
import { healthResponseSchema } from "../../packages/api/src/index.ts";
import { createHandler, type Deps } from "./index.ts";

const noContracts = async () => ({ line: null, quakeRegistry: null });
const ledger = (sequence: number) => async () => ({ jsonrpc: "2.0", id: 1, result: { sequence } });

function setup(deps: Partial<Deps> = {}) {
  const rpc = vi.fn(deps.rpc ?? ledger(1234));
  const handle = createHandler({ rpc, contractIds: deps.contractIds ?? noContracts });
  const call = (path: string, init?: RequestInit) => handle(new Request(`http://localhost${path}`, init));
  return { rpc, call };
}

describe("router", () => {
  it("GET /api/health reports the ledger from getLatestLedger, with nulls before any deploy", async () => {
    const { rpc, call } = setup();
    const response = await call("/api/health");
    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(await response.json())).toEqual({
      network: "testnet",
      latestLedger: 1234,
      contracts: { line: null, quakeRegistry: null },
      settlementUsdc: null,
    });
    expect(rpc).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" });
  });

  it("GET /api/health shows the contract ids once they are deployed", async () => {
    const { call } = setup({ contractIds: async () => ({ line: "CLINE", quakeRegistry: "CQUAKE" }) });
    const body = healthResponseSchema.parse(await (await call("/api/health")).json());
    expect(body.contracts).toEqual({ line: "CLINE", quakeRegistry: "CQUAKE" });
  });

  it("GET /api/health answers 502 when the RPC fails or returns no ledger", async () => {
    const down = setup({
      rpc: async () => {
        throw new Error("timeout");
      },
    });
    const empty = setup({ rpc: async () => ({ jsonrpc: "2.0", id: 1, error: { code: -32603 } }) });
    for (const { call } of [down, empty]) {
      const response = await call("/api/health");
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ error: { code: "RPC_UNAVAILABLE" } });
    }
  });

  it("POST /api/rpc goes through the same RPC client and the allow-list", async () => {
    const { rpc, call } = setup();
    const allowed = await call("/api/rpc", { method: "POST", body: '{"jsonrpc":"2.0","id":2,"method":"getNetwork"}' });
    expect(allowed.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 2, method: "getNetwork" });

    const blocked = await call("/api/rpc", { method: "POST", body: '{"jsonrpc":"2.0","id":3,"method":"sendTransaction"}' });
    expect(blocked.status).toBe(403);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("answers 405 for the wrong method and 404 for unknown paths", async () => {
    const { rpc, call } = setup();
    expect((await call("/api/health", { method: "POST" })).status).toBe(405);
    expect((await call("/api/rpc")).status).toBe(405);
    for (const path of ["/api", "/api/health/", "/api/send", "/health"]) {
      const response = await call(path);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("turns an unexpected failure into a 500 without leaking the cause", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { call } = setup({
      contractIds: async () => {
        throw new Error("deployments/testnet.json is not JSON");
      },
    });
    const response = await call("/api/health");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: { code: "INTERNAL", message: "Internal error" } });
    quiet.mockRestore();
  });
});
