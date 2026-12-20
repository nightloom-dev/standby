// The pay routes through the router: paths, methods, the Origin check and the wiring before a deploy.
import { describe, expect, it, vi } from "vitest";
import { createHandler } from "../index.ts";
import { AMOUNT, makeDeps, makeWorld, ORDER_ID, read, sealed, SETTLE_TX, SPEND_TX, STROOPS } from "./fixtures/world.ts";
import { chainNotDeployed, createPaymentRpc, createSettlementSigner, type PayoutDeps } from "./index.ts";

const ORIGIN = "https://standby.example";
const world = makeWorld();
const HASH = Buffer.from(world.transaction().hash()).toString("hex");

function setup(change: Partial<PayoutDeps> = {}) {
  const deps = makeDeps(world);
  const handle = createHandler({
    rpc: async () => ({ jsonrpc: "2.0", id: 1, result: { sequence: 1 } }),
    allowedOrigin: ORIGIN,
    contractIds: async () => ({ line: world.terms.line, quakeRegistry: null }),
    relay: { allowList: async () => ({ line: null, accountWasmHash: null, webauthnVerifier: null }), apiKey: undefined, fetch },
    // The feed and the tick are not under test here: no feed fetch, no registry.
    fetch: async () => Response.json({ features: [] }),
    now: deps.now,
    tickToken: undefined,
    quakeChain: null,
    payout: { ...deps, ...change },
  });
  const get = async (path: string) => read(world, await handle(new Request(`http://localhost${path}`)));
  const post = async (path: string, body: unknown, origin: string | null = ORIGIN) => {
    const headers: Record<string, string> = origin === null ? {} : { origin };
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return read(world, await handle(new Request(`http://localhost${path}`, { method: "POST", headers, body: text })));
  };
  return { ...deps, get, post };
}
const failure = (status: number, code: string) => ({ status, body: { error: { code, message: expect.any(String) } } });
const QUOTE = { lineId: 3, qrString: "00020101021127-test-qr", fiatAmount: "575" };
const XDR = sealed(world, world.transaction().toXDR());
const SEND = { orderId: ORDER_ID, spendTxHash: SPEND_TX, paymentXdr: XDR };

describe("the pay flow through the router", () => {
  it("runs quote, order, send and status to a paid spend", async () => {
    const { get, post, gaian, payments, chain } = setup();
    expect(await get("/api/rate?country=PH")).toEqual({ status: 200, body: { country: "PH", fiatCurrency: "PHP", exchangeRate: "58.12" } });

    const quote = await post("/api/pay/quote", QUOTE);
    expect(quote).toMatchObject({ status: 200, body: { quoteId: "quo_1", settlementAmount: AMOUNT, amountStroops: String(STROOPS) } });

    const order = await post("/api/pay/order", { quoteId: "quo_1" });
    expect(order).toEqual({ status: 200, body: { orderId: ORDER_ID, settlementAmount: AMOUNT, amountStroops: String(STROOPS), paymentXdr: XDR } });

    // Mom's line.spend(lineId, amountStroops, orderId) lands as SPEND_TX; then the server pays Gaian.
    expect(await post("/api/pay/send", SEND)).toEqual({ status: 200, body: { paymentTxHash: HASH, verify: { status: 1 } } });
    expect(payments.submit).toHaveBeenCalledTimes(1);

    // The poll carries the XDR URL-encoded, as the web sends it (base64 holds "+", "/" and "=").
    const poll = `/api/pay/${ORDER_ID}?xdr=${encodeURIComponent(XDR)}`;
    payments.status.mockResolvedValue("SUCCESS");
    expect((await get(poll)).body).toMatchObject({ outcome: "pending", spendId: 7, paymentTxHash: HASH, settleTxHash: null });
    gaian.order.mockResolvedValue(world.order({ status: 10, statusLabel: "completed" }));
    expect(await get(poll)).toEqual({
      status: 200,
      body: { status: 10, statusLabel: "completed", outcome: "paid", spendId: 7, paymentTxHash: HASH, settleTxHash: SETTLE_TX },
    });
    expect(chain.settle).toHaveBeenCalledExactlyOnceWith(7, true);
  });

  it("refuses every POST from another origin before it reads the body or calls anything", async () => {
    const { post, gaian } = setup();
    for (const [path, body] of [["/api/pay/quote", QUOTE], ["/api/pay/order", { quoteId: "quo_1" }], ["/api/pay/send", SEND]] as const) {
      for (const origin of [null, "https://evil.example", `${ORIGIN}.evil.example`]) {
        expect(await post(path, body, origin)).toEqual(failure(403, "FORBIDDEN_ORIGIN"));
      }
    }
    for (const call of Object.values(gaian)) expect(call).not.toHaveBeenCalled();
  });

  it("answers 405 for the wrong method and 400 for a body that is not JSON", async () => {
    const { get, post } = setup();
    for (const path of ["/api/pay/quote", "/api/pay/order", "/api/pay/send"]) {
      expect(await get(path)).toEqual(failure(405, "METHOD_NOT_ALLOWED"));
      expect(await post(path, "{not json")).toEqual(failure(400, "BAD_REQUEST"));
    }
    expect(await post(`/api/pay/${ORDER_ID}`, {})).toEqual(failure(405, "METHOD_NOT_ALLOWED"));
    expect(await post("/api/rate?country=PH", {})).toEqual(failure(405, "METHOD_NOT_ALLOWED"));
    expect(await get("/api/rate")).toEqual(failure(400, "BAD_REQUEST"));
  });

  it("reads the order id from the path, decoded, and knows no deeper or emptier path", async () => {
    const { get, gaian } = setup();
    await get("/api/pay/ord%2F1%20a");
    expect(gaian.order).toHaveBeenLastCalledWith("ord/1 a");
    for (const path of ["/api/pay", "/api/pay/", `/api/pay/${ORDER_ID}/`, `/api/pay/${ORDER_ID}/x`, "/api/pay/%E0%A4%A"]) {
      expect(await get(path)).toEqual(failure(404, "NOT_FOUND"));
    }
    expect(gaian.order).toHaveBeenCalledTimes(1);
  });

  it("answers INTERNAL on the pay routes as they are wired before the contracts are deployed", async () => {
    const before: Partial<PayoutDeps> = {
      chain: chainNotDeployed,
      deployment: async () => ({ line: null, usdcSac: null, settlement: null }),
      payments: createPaymentRpc(async () => {
        throw new Error("no RPC call is expected");
      }),
      sign: createSettlementSigner(undefined),
    };
    const { get, post, gaian } = setup(before);
    const answers = [
      await post("/api/pay/quote", QUOTE),
      await post("/api/pay/order", { quoteId: "quo_1" }),
      await post("/api/pay/send", SEND),
      await get(`/api/pay/${ORDER_ID}`),
    ];
    for (const answer of answers) {
      expect(answer).toEqual({ status: 500, body: { error: { code: "INTERNAL", message: expect.stringContaining("not deployed") } } });
    }
    for (const call of Object.values(gaian)) expect(call).not.toHaveBeenCalled();
  });

  it("answers a bare 500 for a failure nobody expected, and logs no secret", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    // A rejection of the chain port is UPSTREAM by its contract; a bug outside the ports is not.
    const { post, gaian } = setup();
    gaian.order.mockImplementation(() => {
      throw new TypeError("a bug in the Gaian client");
    });
    expect(await post("/api/pay/send", SEND)).toEqual({ status: 500, body: { error: { code: "INTERNAL", message: "Internal error" } } });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls.flat().map((entry) => (entry instanceof Error ? `${entry.message}\n${entry.stack}` : String(entry))).join("\n")).not.toContain(
      world.settlement.secret(),
    );
    logged.mockRestore();
  });
});
