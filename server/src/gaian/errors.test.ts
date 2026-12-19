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

  it("marks 502 and 503 as retryable, unlike an answer from the API or its firewall", async () => {
    expect(await failure(503, "")).toMatchObject({
      status: 503,
      code: undefined,
      retryable: true,
      message: "Gaian answered HTTP 503: an empty body",
    });
    expect(await failure(502, "<html>Bad Gateway</html>")).toMatchObject({ status: 502, retryable: true });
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

  it("reports a network failure as retryable and keeps the cause", async () => {
    const cause = new TypeError("fetch failed");
    const fetch: typeof globalThis.fetch = () => Promise.reject(cause);
    const error = await createGaian({ ...keys, fetch }).order("ord_1").catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({
      name: "GaianError",
      status: 0,
      code: undefined,
      retryable: true,
      message: "Gaian request failed: fetch failed",
      cause,
    });
  });
});
