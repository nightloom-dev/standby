import { Address, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { demoFamilyResponseSchema, feedResponseSchema, healthSchema, tickResponseSchema } from "../../packages/api/src/index.ts";
import { allowedOriginFrom, createHandler, type Deps } from "./index.ts";
import { chainNotDeployed, createPaymentRpc, createSettlementSigner } from "./payout/index.ts";

const ORIGIN = "https://standby.example";
const TOKEN = "tick-token-of-the-tests";
const NOW = Date.parse("2026-12-19T09:30:00Z");
const TX_HASH = "ab".repeat(32);
const sameOrigin = { method: "POST", headers: { origin: ORIGIN } };
const bearer = (token: string) => ({ method: "POST", headers: { authorization: `Bearer ${token}` } });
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

// One USGS event, an hour old; EMSC answers with no events.
const quake = {
  id: "us7000test",
  properties: { type: "earthquake", net: "us", time: NOW - 3_600_000, mag: 5.1, place: "12 km N of Somewhere", url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000test" },
  geometry: { coordinates: [125.5, 5.5, 10] },
};
const feeds: typeof fetch = async (input) =>
  Response.json({ features: new URL(String(input)).hostname === "earthquake.usgs.gov" ? [quake] : [] });
const registry = () => ({ status: vi.fn(async () => new Map()), attest: vi.fn(async () => TX_HASH) });

function setup(deps: Partial<Deps> = {}) {
  const rpc = vi.fn(deps.rpc ?? ledger(1234));
  const fetch = vi.fn(deps.fetch ?? feeds);
  const channels = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({ success: true, data: { transactionId: "tx-1", hash: TX_HASH, status: "confirmed" } }),
  );
  const handle = createHandler({
    allowedOrigin: ORIGIN,
    tickToken: TOKEN,
    contractIds: noContracts,
    now: () => NOW,
    quakeChain: null,
    relay: { allowList: async () => ({ line: LINE, accountWasmHash: null, webauthnVerifier: null }), apiKey: "test-key", fetch: channels },
    // The pay routes as they are wired before the first deploy; their tests are in payout/routes.test.ts.
    payout: {
      gaian: null,
      gaianUserId: undefined,
      chain: chainNotDeployed,
      deployment: async () => ({ line: null, usdcSac: null, settlement: null }),
      payments: createPaymentRpc(rpc),
      sign: createSettlementSigner(undefined),
    },
    ...deps,
    rpc,
    fetch,
  });
  const call = (path: string, init?: RequestInit) => handle(new Request(`http://localhost${path}`, init));
  return { rpc, fetch, channels, call };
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
      data: { transactionId: "tx-1", hash: TX_HASH, status: "confirmed" },
    });
    expect(channels).toHaveBeenCalledTimes(1);

    const refused = await call("/api/send", init(lineCall("settle")));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "NOT_ALLOWED" } });
    expect(channels).toHaveBeenCalledTimes(1);
  });

  it("GET /api/feed lists the quakes of the last `days` days, 7 by default", async () => {
    const { call } = setup();
    const response = await call("/api/feed");
    expect(response.status).toBe(200);
    expect(feedResponseSchema.parse(await response.json())).toEqual({
      quakes: [
        {
          quakeId: "us7000test",
          feeds: {
            usgs: {
              sourceId: "us7000test", author: "us", timeMs: NOW - 3_600_000,
              lat: 5.5, lon: 125.5, depthKm: 10, mag: 5.1, place: "12 km N of Somewhere", url: quake.properties.url,
            },
          },
          onchain: { confirmed: false, txHash: null },
        },
      ],
    });
    expect(feedResponseSchema.parse(await (await call("/api/feed?days=1")).json()).quakes).toHaveLength(1);
  });

  it("GET /api/feed refuses `days` outside 1 to 7 before it asks any feed", async () => {
    const { fetch, call } = setup();
    for (const days of ["0", "8", "1.5", "week"]) {
      const response = await call(`/api/feed?days=${days}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("GET /api/feed answers 502 when USGS is down", async () => {
    const { call } = setup({ fetch: async () => new Response("busy", { status: 503 }) });
    const response = await call("/api/feed");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: "UPSTREAM", message: "USGS feed failed: HTTP 503" } });
  });

  it("POST /api/watch/tick runs with the Bearer token and needs no Origin", async () => {
    const quakeChain = registry();
    const { call } = setup({ quakeChain });
    const response = await call("/api/watch/tick", bearer(TOKEN));
    expect(response.status).toBe(200);
    expect(tickResponseSchema.parse(await response.json())).toEqual({
      attested: [{ quakeId: "us7000test", feed: "usgs", txHash: TX_HASH }],
      confirmed: [],
      failed: [],
    });
    expect(quakeChain.attest).toHaveBeenCalledTimes(1);
  });

  it("POST /api/watch/tick answers 401 without the right token, and to everyone while the server has none", async () => {
    const anyToken = [bearer(TOKEN), bearer(""), bearer("undefined")];
    const refused: [tickToken: string | undefined, init: RequestInit][] = [
      [TOKEN, { method: "POST" }],
      [TOKEN, sameOrigin],
      [TOKEN, bearer(`${TOKEN}x`)],
      [TOKEN, bearer(TOKEN.slice(0, -1))],
      [TOKEN, { method: "POST", headers: { authorization: `bearer ${TOKEN}` } }],
      [TOKEN, { method: "POST", headers: { authorization: TOKEN } }],
      ...anyToken.map((init): [undefined, RequestInit] => [undefined, init]),
    ];
    for (const [tickToken, init] of refused) {
      const quakeChain = registry();
      const { fetch, call } = setup({ tickToken, quakeChain });
      const response = await call("/api/watch/tick", init);
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
      expect(fetch).not.toHaveBeenCalled();
      expect(quakeChain.status).not.toHaveBeenCalled();
    }
  });

  it("POST /api/watch/tick answers 502 while no registry is deployed", async () => {
    const { fetch, call } = setup();
    const response = await call("/api/watch/tick", bearer(TOKEN));
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: "UPSTREAM", message: "quake-registry is not deployed" } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("POST /api/demo/family checks Origin and seeds a replay line through demoChain", async () => {
    const demoChain = {
      linesOf: vi.fn(async () => []),
      payerCount: vi.fn(async () => 0),
      createReplayLine: vi.fn(async () => 4),
      joinDemoPayers: vi.fn(async () => undefined),
    };
    const { call } = setup({ demoChain });
    const body = JSON.stringify({ recipient: LINE });

    const forbidden = await call("/api/demo/family", { method: "POST", body });
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ error: { code: "FORBIDDEN_ORIGIN" } });
    expect(demoChain.linesOf).not.toHaveBeenCalled();

    const ok = await call("/api/demo/family", { ...sameOrigin, body });
    expect(ok.status).toBe(200);
    expect(demoFamilyResponseSchema.parse(await ok.json())).toEqual({ lineId: 4, reused: false });
    expect(demoChain.createReplayLine).toHaveBeenCalledWith(LINE, NOW);
    expect(demoChain.joinDemoPayers).toHaveBeenCalledWith(4);
  });

  it("answers 405 for the wrong method and 404 for unknown paths", async () => {
    const { rpc, call } = setup();
    expect((await call("/api/health", { method: "POST" })).status).toBe(405);
    expect((await call("/api/rpc")).status).toBe(405);
    expect((await call("/api/send")).status).toBe(405);
    expect((await call("/api/watch/tick")).status).toBe(405);
    expect((await call("/api/feed", sameOrigin)).status).toBe(405);
    expect((await call("/api/demo/family")).status).toBe(405);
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

describe("allowedOriginFrom", () => {
  it("takes ALLOWED_ORIGIN first, else the Vercel production domain, else nothing", () => {
    const vercel = { VERCEL_PROJECT_PRODUCTION_URL: "standby.example.app" };
    expect(allowedOriginFrom({ ALLOWED_ORIGIN: ORIGIN, ...vercel })).toBe(ORIGIN);
    expect(allowedOriginFrom(vercel)).toBe("https://standby.example.app");
    expect(allowedOriginFrom({ ALLOWED_ORIGIN: "", VERCEL_PROJECT_PRODUCTION_URL: "" })).toBeUndefined();
    expect(allowedOriginFrom({})).toBeUndefined();
  });
});
