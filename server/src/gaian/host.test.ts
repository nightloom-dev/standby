// INV-1: the client talks to the Gaian sandbox and to nothing else, on the path it signed.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGaian, GAIAN_BASE_URL, type KycSubmission } from "./index.ts";
import { sign } from "./sign.ts";

const keys = { apiKey: "gaian_pub_test", apiSecret: "gaian_secret_test" };
const order = { success: true, requestId: "srv-1", data: { orderId: "ord_1", status: 1 } };

afterEach(() => vi.restoreAllMocks());

describe("host (INV-1)", () => {
  it("is the sandbox", () => {
    expect(GAIAN_BASE_URL).toBe("https://sandbox.gaian.network");
  });

  it("refuses an id that could change the path, before anything is sent", async () => {
    const urls: string[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      urls.push(String(input));
      return Response.json(order);
    };
    const gaian = createGaian({ ...keys, fetch });
    const ids = ["..", ".", "a/b", "a?b", "a#b", "", "a".repeat(129), "https://evil.example/x", "a%2Fb", "a b", "a\\b", "ord_1\n"];
    const calls = (id: string) => [gaian.order(id), gaian.verifyOrder(id, "c0ffee"), gaian.markets(id), gaian.submitKyc(id, {} as KycSubmission)];
    for (const id of ids) {
      for (const call of calls(id)) {
        await expect(call).rejects.toMatchObject({ name: "GaianError", status: 400, code: "BAD_REQUEST", retryable: false });
      }
    }
    expect(urls).toEqual([]);
    // The longest id that passes, and every character class it allows.
    await gaian.order(`ord_1-${"a".repeat(122)}`).catch(() => undefined); // the fake answer is about ord_1
    await gaian.verifyOrder("ord_1", "c0ffee");
    expect(urls).toEqual([`${GAIAN_BASE_URL}/api/v2/orders/ord_1-${"a".repeat(122)}`, `${GAIAN_BASE_URL}/api/v2/orders/ord_1/verify`]);
  });

  it("signs the query exactly as it goes on the wire, percent-encoding included", async () => {
    const urls: string[] = [];
    const signatures: (string | null)[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      urls.push(String(input));
      signatures.push(new Headers(init?.headers).get("X-Gaian-Signature"));
      return Response.json({ success: true, data: { rates: [] } });
    };
    await createGaian({ ...keys, fetch, now: () => 1_766_140_000_000 }).rate("P H+1");
    const path = "/api/v2/exchange-rate";
    const query = "country=P+H%2B1";
    expect(urls).toEqual([`${GAIAN_BASE_URL}${path}?${query}`]);
    expect(signatures).toEqual([sign({ ...keys, method: "GET", path, query, body: "", timestamp: 1_766_140_000 })]);
  });

  it("has no option that names another host, and uses the global fetch by default", async () => {
    const seen = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(order));
    // @ts-expect-error: the base URL is not an option
    await createGaian({ ...keys, baseUrl: "https://evil.example" }).order("ord_1");
    expect(seen).toHaveBeenCalledWith(`${GAIAN_BASE_URL}/api/v2/orders/ord_1`, expect.anything());
  });

  it("has one URL in its source and reads no env variable", () => {
    const dir = new URL(".", import.meta.url);
    const sources = readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
    const code = sources.map((file) => readFileSync(new URL(file, dir), "utf8")).join("\n");
    expect(sources.length).toBeGreaterThan(0);
    expect(code.match(/https?:\/\/[^\s"'`]+/g)).toEqual([GAIAN_BASE_URL]);
    expect(code).not.toContain("process.env");
  });
});
