// INV-1: the client talks to the Gaian sandbox and to nothing else.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGaian, GAIAN_BASE_URL } from "./index.ts";

const keys = { apiKey: "gaian_pub_test", apiSecret: "gaian_secret_test" };
const order = { success: true, requestId: "srv-1", data: { orderId: "ord_1", status: 1 } };

afterEach(() => vi.restoreAllMocks());

describe("host (INV-1)", () => {
  it("is the sandbox", () => {
    expect(GAIAN_BASE_URL).toBe("https://sandbox.gaian.network");
  });

  it("stays on the sandbox whatever the ids are", async () => {
    const urls: URL[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      urls.push(new URL(String(input)));
      return Response.json(order);
    };
    const gaian = createGaian({ ...keys, fetch });
    for (const id of ["..", "../../x", "//evil.example/x", "@evil.example", "https://evil.example", "a?b=1#c", "a\\b"]) {
      await gaian.order(id);
      await gaian.verifyOrder(id, "c0ffee");
      await gaian.markets(id).catch(() => undefined); // the fake answer is an order, not markets
    }
    expect(urls).toHaveLength(21);
    for (const url of urls) {
      expect(url.origin).toBe(GAIAN_BASE_URL);
      expect(url.pathname).toMatch(/^\/api\/v2\//);
      expect(url.search + url.hash).toBe("");
    }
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
