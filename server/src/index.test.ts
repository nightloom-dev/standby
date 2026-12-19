import { Address, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { healthSchema } from "../../packages/api/src/index.ts";
import { createHandler, type Deps } from "./index.ts";

const ORIGIN = "https://standby.example";
const sameOrigin = { method: "POST", headers: { origin: ORIGIN } };
const noContracts = async () => ({ line: null, quakeRegistry: null });
const ledger = (sequence: number) => async () => ({ jsonrpc: "2.0", id: 1, result: { sequence } });

const LINE = StrKey.encodeContract(hash(new TextEncoder().encode("line")));
const lineCall = (name: string) =>
  JSON.stringify({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(LINE).toScAddress(), functionName: name, args: [] }),
    ).toXdr("base64"),
    auth: [],
  });

function setup(deps: Partial<Deps> = {}) {
  const rpc = vi.fn(deps.rpc ?? ledger(1234));
  const channels = vi.fn<typeof fetch>(async () =>
    Response.json({ success: true, data: { transactionId: "tx-1", hash: "ab".repeat(32), status: "confirmed" } }),
  );
  const handle = createHandler({
    rpc,
    contractIds: deps.contractIds ?? noContracts,
    allowedOrigin: "allowedOrigin" in deps ? deps.allowedOrigin : ORIGIN,
    relay: { allowList: async () => ({ line: LINE, accountWasmHash: null }), apiKey: "test-key", fetch: channels },
  });
  const call = (path: string, init?: RequestInit) => handle(new Request(`http://localhost${path}`, init));
  return { rpc, channels, call };
}

describe("router", () => {
  it("GET /api/health reports the ledger from getLatestLedger, with nulls before any deploy", async () => {
    const { rpc, call } = setup();
    const response = await call("/api/health");
    expect(response.status).toBe(200);
    expect(healthSchema.parse(await response.json())).toEqual({
      network: "testnet",
      latestLedger: 1234,
      line: null,
      quakeRegistry: null,
      settlementUsdc: null,
    });
    expect(rpc).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" });
  });

  it("GET /api/health shows the contract ids once they are deployed", async () => {
    const { call } = setup({ contractIds: async () => ({ line: "CLINE", quakeRegistry: "CQUAKE" }) });
    const body = healthSchema.parse(await (await call("/api/health")).json());
    expect(body).toMatchObject({ line: "CLINE", quakeRegistry: "CQUAKE" });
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
      expect(await response.json()).toMatchObject({ error: { code: "UPSTREAM" } });
    }
  });

  it("POST /api/rpc goes through the same RPC client and the allow-list", async () => {
    const { rpc, call } = setup();
    const allowed = await call("/api/rpc", { ...sameOrigin, body: '{"jsonrpc":"2.0","id":2,"method":"getNetwork"}' });
    expect(allowed.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith({ jsonrpc: "2.0", id: 2, method: "getNetwork" });

    const blocked = await call("/api/rpc", { ...sameOrigin, body: '{"jsonrpc":"2.0","id":3,"method":"sendTransaction"}' });
    expect(blocked.status).toBe(403);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("POST from another origin, or with no Origin, is refused before anything is forwarded", async () => {
    const { rpc, call } = setup();
    const body = '{"jsonrpc":"2.0","id":4,"method":"getNetwork"}';
    const others: Record<string, string>[] = [{ origin: "https://evil.example" }, { origin: `${ORIGIN}.evil.example` }, {}];
    for (const headers of others) {
      const response = await call("/api/rpc", { method: "POST", headers, body });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN_ORIGIN" } });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("POST /api/send answers only to the allowed origin, before it reads the body", async () => {
    const post = (origin: string | null, body = "{not json"): RequestInit => ({
      method: "POST",
      body,
      headers: origin === null ? undefined : { origin },
    });
    const { channels, call } = setup();
    for (const origin of [null, "https://evil.example", `${ORIGIN}/`, "null"]) {
      const response = await call("/api/send", post(origin));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN_ORIGIN" } });
    }
    // ALLOWED_ORIGIN unset: no origin is accepted, not even an absent one.
    const unset = setup({ allowedOrigin: undefined });
    for (const origin of [null, ORIGIN, "undefined"]) {
      expect((await unset.call("/api/send", post(origin, lineCall("spend")))).status).toBe(403);
    }
    expect((await call("/api/send", post(ORIGIN))).status).toBe(400);
    expect(channels).not.toHaveBeenCalled();
    expect(unset.channels).not.toHaveBeenCalled();
  });

  it("POST /api/send relays an allow-listed call and answers in the relayer client's shape", async () => {
    const { channels, call } = setup();
    const init = (body: string) => ({ method: "POST", body, headers: { origin: ORIGIN } });

    const sent = await call("/api/send", init(lineCall("spend")));
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({
      success: true,
      data: { transactionId: "tx-1", hash: "ab".repeat(32), status: "confirmed" },
    });
    expect(channels).toHaveBeenCalledTimes(1);

    const refused = await call("/api/send", init(lineCall("settle")));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "NOT_ALLOWED" } });
    expect(channels).toHaveBeenCalledTimes(1);
  });

  it("answers 405 for the wrong method and 404 for unknown paths", async () => {
    const { rpc, call } = setup();
    expect((await call("/api/health", { method: "POST" })).status).toBe(405);
    expect((await call("/api/rpc")).status).toBe(405);
    expect((await call("/api/send")).status).toBe(405);
    for (const path of ["/api", "/api/health/", "/api/send/", "/health"]) {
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
