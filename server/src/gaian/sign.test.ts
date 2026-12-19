import { describe, expect, it } from "vitest";
import { canonicalBody, sign } from "./sign.ts";

// Fake credentials. The expected signatures come from the recipe that passed Gaian's live check.
const base = { apiKey: "gaian_pub_test", apiSecret: "gaian_secret_test", timestamp: 1766140000 };

describe("canonicalBody", () => {
  it("sorts the top-level keys and writes compact JSON", () => {
    const body = { qrString: "QR", amount: 10, chainId: 148, settlementCurrency: "USDC", userId: "usr_1", fromAddress: "GABC" };
    expect(canonicalBody(body)).toBe(
      '{"amount":10,"chainId":148,"fromAddress":"GABC","qrString":"QR","settlementCurrency":"USDC","userId":"usr_1"}',
    );
  });

  it("is empty without a body and drops fields that are not set", () => {
    expect(canonicalBody(undefined)).toBe("");
    expect(canonicalBody({ qrString: "QR", country: undefined })).toBe('{"qrString":"QR"}');
  });

  it("keeps non-ASCII text as it is", () => {
    expect(canonicalBody({ lastName: "Peña" })).toBe('{"lastName":"Peña"}');
  });
});

describe("sign", () => {
  it("signs a POST with a body", () => {
    const body = '{"amount":10,"chainId":148,"fromAddress":"GABC","qrString":"QR","settlementCurrency":"USDC","userId":"usr_1"}';
    expect(sign({ ...base, method: "POST", path: "/api/v2/quote", query: "", body })).toBe(
      "n9Vg6V6EB9ZrkKx5ZHEnpt0GwI9MeT5LxRIk8SS5a30=",
    );
  });

  it("signs a GET with a query", () => {
    expect(sign({ ...base, method: "GET", path: "/api/v2/exchange-rate", query: "country=PH", body: "" })).toBe(
      "P0y_58qxv4Qmm1sOSEa8yeZE-PVvZ8bu1flB2pYiyGA=",
    );
  });

  it("signs a POST without a body", () => {
    expect(sign({ ...base, method: "POST", path: "/api/v2/users", query: "", body: "" })).toBe(
      "J7J_X83M-dy8Ux4ykVW82QBUH4m46FN7E2l1bUoQ598=",
    );
  });

  it("uses the URL-safe alphabet and keeps the padding", () => {
    for (let timestamp = base.timestamp; timestamp < base.timestamp + 50; timestamp++) {
      expect(sign({ ...base, timestamp, method: "GET", path: "/api/v2/orders/ord_1", query: "", body: "" })).toMatch(
        /^[A-Za-z0-9_-]{43}=$/,
      );
    }
  });
});
