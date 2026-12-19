import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGaian, GaianError } from "./index.ts";

const keys = { apiKey: "gaian_pub_test", apiSecret: "gaian_secret_test" };

/** The error of `order("ord_1")` when Gaian answers with this status and body. */
async function failure(status: number, answer: unknown): Promise<GaianError> {
  const fetch: typeof globalThis.fetch = async () =>
    new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status });
  const error = await createGaian({ ...keys, fetch }).order("ord_1").catch((cause: unknown) => cause);
  if (!(error instanceof GaianError)) throw new Error("expected a GaianError");
  return error;
}

afterEach(() => vi.restoreAllMocks());

describe("errors", () => {
  it("reads the flat message of the user API", async () => {
    expect(await failure(401, { message: "invalid or unrecognized Gaian Key" })).toMatchObject({
      status: 401,
      code: undefined,
      message: "invalid or unrecognized Gaian Key",
      retryable: false,
    });
  });

  it("reads code and message from the payment error envelope", async () => {
    const envelope = {
      success: false,
      requestId: "srv-1",
      error: { code: "QR_INVALID", message: "QR string is not valid", details: { field: "qrString" } },
    };
    expect(await failure(422, envelope)).toMatchObject({
      status: 422,
      code: "QR_INVALID",
      message: "QR string is not valid",
      retryable: false,
    });
    expect(await failure(200, envelope)).toMatchObject({ status: 200, code: "QR_INVALID" });
  });

  it("marks 502, 503 and 504 as retryable, unlike an answer from the API or its firewall", async () => {
    expect(await failure(503, "")).toMatchObject({
      status: 503,
      code: undefined,
      retryable: true,
      message: "Gaian answered HTTP 503: an empty body",
    });
    expect(await failure(502, "<html>Bad Gateway</html>")).toMatchObject({ status: 502, retryable: true });
    expect(await failure(504, "Gateway Timeout")).toMatchObject({ status: 504, retryable: true });
    expect(await failure(403, "error code: 1010")).toMatchObject({
      status: 403,
      retryable: false,
      message: "Gaian answered HTTP 403: error code: 1010",
    });
    expect(await failure(500, { message: "internal" })).toMatchObject({ status: 500, retryable: false });
  });

  it("rejects a 2xx answer of the wrong shape and names the field", async () => {
    const missing = await failure(200, { success: true, requestId: "srv-1", data: { status: 10 } });
    expect(missing).toMatchObject({ status: 200, code: undefined, retryable: false });
    expect(missing.message).toContain("orderId");
    expect(await failure(200, { success: true, data: { orderId: "ord_1", status: "10" } })).toMatchObject({ status: 200 });
    expect(await failure(200, "<html>ok</html>")).toMatchObject({ status: 200, retryable: false });
  });

  it("gives up after 10 s with a retryable error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const timedOut = AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
    const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timedOut);
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      init?.signal?.throwIfAborted();
      return new Response("{}");
    };
    const error = await createGaian({ ...keys, fetch }).order("ord_1").catch((cause: unknown) => cause);
    expect(limit).toHaveBeenCalledWith(10_000);
    expect(error).toMatchObject({
      name: "GaianError",
      status: 0,
      retryable: true,
      message: "Gaian did not answer within 10 s",
    });
  });

  it("reports a network failure as retryable, with a fixed text and no cause", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch: typeof globalThis.fetch = () => Promise.reject(new TypeError("fetch failed", { cause: new Error("ENOTFOUND") }));
    const error = await createGaian({ ...keys, fetch }).order("ord_1").catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({ name: "GaianError", status: 0, code: undefined, retryable: true, message: "The request to Gaian failed" });
    expect(error).not.toHaveProperty("cause");
    expect(log).toHaveBeenCalledWith("gaian: the request failed", "TypeError");
  });

  it("never repeats the key: not in the error, its cause or the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const parts = [randomUUID(), randomUUID(), randomUUID()];
    const apiKey = `${parts[0]}\r\n${parts[1]}\0${parts[2]}`;
    // What undici's fetch does first, without the network: it builds the request, and a control
    // character in a header value makes that throw with the value in the message.
    let thrown: unknown;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      try {
        new Request(input, init);
      } catch (cause) {
        thrown = cause;
        throw cause;
      }
      return new Response("{}");
    };
    const error = await createGaian({ apiKey, apiSecret: keys.apiSecret, fetch }).order("ord_1").catch((cause: unknown) => cause);
    expect(String(thrown)).toContain(parts[0]); // the premise
    expect(error).toMatchObject({ name: "GaianError", status: 0, message: "The request to Gaian failed" });
    const seen = inspect([error, log.mock.calls], { depth: 8, showHidden: true });
    for (const part of parts) expect(seen).not.toContain(part);
  });

  it("treats a 2xx with an error, success: false or nothing but a message as a failure", async () => {
    const order = { orderId: "ord_1", status: 10 };
    expect(await failure(200, { success: true, data: order, error: { code: "CONFLICT", message: "taken" } })).toMatchObject({
      status: 200,
      code: "CONFLICT",
      message: "taken",
      retryable: false,
    });
    expect(await failure(200, { success: false, data: order })).toMatchObject({ status: 200, retryable: false });
    expect(await failure(201, { message: "Order not found" })).toMatchObject({ status: 201, message: "Order not found" });
    expect(await failure(200, { requestId: "srv-1", message: "Order not found" })).toMatchObject({ message: "Order not found" });
    expect(await failure(200, { success: true, data: { message: "Order not found" } })).toMatchObject({ status: 200 });
    expect(await failure(200, {})).toMatchObject({ status: 200, message: "Gaian answered HTTP 200: {}" });
  });

  it("refuses an answer about another order", async () => {
    const other = await failure(200, { success: true, data: { orderId: "ord_2", status: 10 } });
    expect(other).toMatchObject({ status: 200, retryable: false });
    expect(other.message).toContain("another order");
  });

  it("reads money only as plain decimals", async () => {
    const answer = (settlementAmount: unknown) => ({ success: true, data: { orderId: "ord_1", status: 1, settlementAmount } });
    const settlement = async (value: unknown) => {
      const fetch: typeof globalThis.fetch = async () => Response.json(answer(value));
      return (await createGaian({ ...keys, fetch }).order("ord_1")).settlementAmount;
    };
    expect(await settlement("9.8765432")).toBe("9.8765432");
    expect(await settlement(9.8765432)).toBe("9.8765432");
    expect(await settlement(0)).toBe("0");
    for (const value of ["", "1e-7", 1e-7, 1e21, "1E3", "-1", -1, " 1", "1.", ".5", "0x10", "1,5", "Infinity"]) {
      const error = await failure(200, answer(value));
      expect(error).toMatchObject({ status: 200, retryable: false });
      expect(error.message).toContain("settlementAmount");
    }
  });
});
