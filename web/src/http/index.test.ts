import { expect, test } from "vitest";
import { PortError } from "../ports.ts";
import { createHttpPorts, errorFromResponse } from "./index.ts";

const health = { network: "testnet", latestLedger: 812_345, line: null, quakeRegistry: null, settlementUsdc: null };

/** A fetch that answers every request with one JSON body, and remembers what it was asked. */
function answering(status: number, body: unknown) {
  const calls: { path: string; init: RequestInit | undefined }[] = [];
  const send = async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { send, calls };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  );
  if (!(error instanceof PortError)) throw new Error("expected a PortError");
  return error.code;
}

test("a 200 answer is parsed with the route's schema", async () => {
  const { send, calls } = answering(200, health);
  expect(await createHttpPorts(send).health()).toEqual(health);
  expect(calls[0]?.path).toBe("/api/health");
});

test("feed asks for the days and unwraps the quakes", async () => {
  const { send, calls } = answering(200, { quakes: [] });
  expect(await createHttpPorts(send).feed(3)).toEqual([]);
  expect(calls[0]?.path).toBe("/api/feed?days=3");
});

test("a POST carries its body as JSON and an order id is escaped in the path", async () => {
  const order = { orderId: "ord_1", settlementAmount: "25.0", amountStroops: "250000000", paymentXdr: "AAAA+b/c=" };
  const post = answering(200, order);
  expect(await createHttpPorts(post.send).payOrder({ quoteId: "q/1" })).toEqual(order);
  expect(post.calls[0]?.init?.method).toBe("POST");
  expect(post.calls[0]?.init?.body).toBe('{"quoteId":"q/1"}');

  const get = answering(404, { error: { code: "NOT_FOUND", message: "no such order" } });
  expect(await codeOf(createHttpPorts(get.send).payStatus("a/b"))).toBe("NOT_FOUND");
  expect(get.calls[0]?.path).toBe("/api/pay/a%2Fb");
});

test("the status poll carries the payment XDR URL-encoded, and an order without one is refused", async () => {
  const get = answering(404, { error: { code: "NOT_FOUND", message: "no such order" } });
  await codeOf(createHttpPorts(get.send).payStatus("ord_1", "AAAA+b/c="));
  const path = get.calls[0]?.path ?? "";
  expect(path).toBe("/api/pay/ord_1?xdr=AAAA%2Bb%2Fc%3D");
  expect(new URL(path, "http://x").searchParams.get("xdr")).toBe("AAAA+b/c=");

  // An older server's answer: no XDR to carry, so the web stops before mom signs a spend.
  const old = answering(200, { orderId: "ord_1", settlementAmount: "25.0", amountStroops: "250000000" });
  expect(await codeOf(createHttpPorts(old.send).payOrder({ quoteId: "q1" }))).toBe("BAD_RESPONSE");
});

test("an error envelope keeps its code, contract error names included", async () => {
  const closed = answering(409, { error: { code: "LineClosed", message: "now_s >= open_until" } });
  const quote = { lineId: 1, qrString: "000201", fiatAmount: "150.00" };
  expect(await codeOf(createHttpPorts(closed.send).payQuote(quote))).toBe("LineClosed");
  expect(errorFromResponse(502, { error: { code: "UPSTREAM", message: "RPC timed out" } }).message).toBe(
    "RPC timed out",
  );
});

test("a failure without a known envelope is UPSTREAM from a 5xx, BAD_RESPONSE otherwise", () => {
  expect(errorFromResponse(500, undefined).code).toBe("UPSTREAM");
  expect(errorFromResponse(504, "<html>Gateway Timeout</html>").code).toBe("UPSTREAM");
  expect(errorFromResponse(418, { error: { code: "TEAPOT", message: "?" } }).code).toBe("BAD_RESPONSE");
});

test("a 200 body the schema refuses is BAD_RESPONSE", async () => {
  expect(await codeOf(createHttpPorts(answering(200, { network: "testnet" }).send).health())).toBe(
    "BAD_RESPONSE",
  );
  expect(await codeOf(createHttpPorts(answering(200, "<html>").send).health())).toBe("BAD_RESPONSE");
});

test("a request that never gets an answer is NETWORK", async () => {
  const send = async (): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  };
  expect(await codeOf(createHttpPorts(send).health())).toBe("NETWORK");
});

test("demoFamily posts the recipient address and parses lineId and reused", async () => {
  const recipient = `C${"A".repeat(55)}`;
  const post = answering(200, { lineId: 4, reused: false });
  expect(await createHttpPorts(post.send).demoFamily(recipient)).toEqual({ lineId: 4, reused: false });
  expect(post.calls[0]?.path).toBe("/api/demo/family");
  expect(post.calls[0]?.init?.method).toBe("POST");
  expect(post.calls[0]?.init?.body).toBe(JSON.stringify({ recipient }));
});
