import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import * as api from "./index.ts";

const txHash = "5f".repeat(32);
const address = (prefix: "C" | "G", fill: string) => prefix + fill.repeat(55);

const health: api.Health = {
  network: "testnet",
  latestLedger: 1234,
  line: address("C", "A"),
  quakeRegistry: address("C", "B"),
  settlementUsdc: "1085000000",
};

const usgs: api.FeedReading = {
  sourceId: "us7000abcd",
  author: "us",
  timeMs: 1797638400000,
  lat: 5.8123,
  lon: -125.25,
  depthKm: 10,
  mag: 4.9,
  place: "central East Pacific Rise",
  url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000abcd",
};
const emsc: api.FeedReading = {
  ...usgs,
  sourceId: "20261219_0000042",
  author: "EMSC",
  timeMs: usgs.timeMs + 1200,
  mag: 5,
  place: "CENTRAL EAST PACIFIC RISE",
  url: "https://www.seismicportal.eu/eventdetails.html?unid=20261219_0000042",
};
const confirmedQuake: api.FeedQuake = {
  quakeId: usgs.sourceId,
  feeds: { usgs, emsc },
  onchain: { confirmed: true, txHash },
};
const pendingQuake: api.FeedQuake = {
  quakeId: usgs.sourceId,
  feeds: { usgs },
  onchain: { confirmed: false, txHash: null },
};

// The split example of line.md §5: 100 USDC over three payers, the second one capped.
const shares: api.Share[] = [
  { payer: address("G", "A"), amount: "553846154", fair: "400000000" },
  { payer: address("G", "B"), amount: "100000000", fair: "350000000" },
  { payer: address("G", "C"), amount: "346153846", fair: "250000000" },
];
const quote: api.PayQuoteResponse = {
  quoteId: "quote-1",
  expiresAtMs: 1797638520000,
  country: "PH",
  fiatCurrency: "PHP",
  fiatAmount: "5600",
  beneficiaryName: null,
  exchangeRate: "56.25",
  protocolFeeUsd: "0.4",
  minimumFeeUsd: "0.1",
  settlementAmount: "100",
  amountStroops: "1000000000",
  shares,
};
const order: api.PayOrderResponse = { orderId: "order-1", settlementAmount: "100", amountStroops: "1000000000", paymentXdr: "AAAAAgAAAAA=" };
const status: api.PayStatusResponse = {
  status: 10,
  statusLabel: "completed",
  outcome: "paid",
  spendId: 1,
  paymentTxHash: txHash,
  settleTxHash: txHash,
};

const cases: [name: string, schema: ZodType, valid: unknown, invalid: unknown][] = [
  ["errorCodeSchema", api.errorCodeSchema, "InsufficientLine", "INSUFFICIENT_LINE"],
  [
    "apiErrorSchema",
    api.apiErrorSchema,
    { error: { code: "QR_INVALID", message: "Gaian could not read the QR" } },
    { error: { code: "QR_INVALID" } },
  ],
  ["healthSchema", api.healthSchema, health, { ...health, settlementUsdc: "108.5" }],
  [
    "healthSchema before the first deploy",
    api.healthSchema,
    { ...health, line: null, quakeRegistry: null, settlementUsdc: null },
    { ...health, line: undefined },
  ],
  ["sendRequestSchema { func, auth }", api.sendRequestSchema, { func: "AAAAAA==", auth: ["AAAAAQ=="] }, { func: "AAAAAA==" }],
  ["sendRequestSchema { xdr }", api.sendRequestSchema, { xdr: "AAAAAg==" }, { xdr: "not base64" }],
  ["feedReadingSchema", api.feedReadingSchema, usgs, { ...usgs, url: "javascript:alert(1)" }],
  ["feedQuakeSchema", api.feedQuakeSchema, confirmedQuake, { ...confirmedQuake, feeds: { emsc } }],
  [
    "feedResponseSchema",
    api.feedResponseSchema,
    { quakes: [confirmedQuake, pendingQuake] },
    { quakes: [{ ...pendingQuake, onchain: { confirmed: false } }] },
  ],
  [
    "tickResponseSchema",
    api.tickResponseSchema,
    {
      attested: [{ quakeId: usgs.sourceId, feed: "emsc", txHash }],
      confirmed: [usgs.sourceId],
      failed: [{ quakeId: "us7000wxyz", feed: "usgs", message: "attest timed out" }],
    },
    { attested: [{ quakeId: usgs.sourceId, feed: "jma", txHash }], confirmed: [], failed: [] },
  ],
  ["rateQuerySchema", api.rateQuerySchema, { country: "PH" }, { country: "PHL" }],
  [
    "rateResponseSchema",
    api.rateResponseSchema,
    { country: "PH", fiatCurrency: "PHP", exchangeRate: "56.25" },
    { country: "PH", fiatCurrency: "PHP", exchangeRate: 56.25 },
  ],
  ["shareSchema", api.shareSchema, shares[0], { ...shares[0], amount: "-1" }],
  [
    "payQuoteRequestSchema",
    api.payQuoteRequestSchema,
    { lineId: 1, qrString: "00020101021127", fiatAmount: "5600" },
    { lineId: 0, qrString: "00020101021127", fiatAmount: "5600" },
  ],
  ["payQuoteResponseSchema", api.payQuoteResponseSchema, quote, { ...quote, amountStroops: "1000000000.0" }],
  [
    "payOrderRequestSchema",
    api.payOrderRequestSchema,
    { quoteId: quote.quoteId, simulate: "fail" },
    { quoteId: quote.quoteId, simulate: "pass" },
  ],
  ["payOrderResponseSchema", api.payOrderResponseSchema, order, { ...order, paymentXdr: "" }],
  [
    "paySendRequestSchema",
    api.paySendRequestSchema,
    { orderId: order.orderId, spendTxHash: txHash, paymentXdr: order.paymentXdr },
    { orderId: order.orderId, spendTxHash: txHash },
  ],
  ["payStatusQuerySchema", api.payStatusQuerySchema, { xdr: order.paymentXdr }, { xdr: "" }],
  [
    "paySendResponseSchema",
    api.paySendResponseSchema,
    { paymentTxHash: txHash, verify: { status: 1 } },
    { paymentTxHash: txHash, verify: {} },
  ],
  ["payStatusResponseSchema", api.payStatusResponseSchema, status, { ...status, outcome: "Paid" }],
  ["demoFamilyRequestSchema", api.demoFamilyRequestSchema, { recipient: address("C", "A") }, { recipient: address("G", "A") }],
  ["demoFamilyResponseSchema", api.demoFamilyResponseSchema, { lineId: 4, reused: false }, { lineId: 0, reused: false }],
];

describe("schemas of server-api.md", () => {
  it.each(cases)("%s parses a valid example and rejects an invalid one", (_name, schema, valid, invalid) => {
    expect(schema.parse(valid)).toEqual(valid);
    expect(schema.safeParse(invalid).success).toBe(false);
  });

  it("feedQuerySchema reads days from the query string, 7 by default, 1 to 7 only", () => {
    expect(api.feedQuerySchema.parse({})).toEqual({ days: 7 });
    expect(api.feedQuerySchema.parse({ days: "3" })).toEqual({ days: 3 });
    for (const days of ["0", "8", "2.5", "week", ""]) {
      expect(api.feedQuerySchema.safeParse({ days }).success).toBe(false);
    }
  });

  it("errorStatus follows the table of §3", () => {
    expect(api.errorStatus.BAD_REQUEST).toBe(400);
    expect(api.errorStatus.InsufficientLine).toBe(409);
    expect(api.errorStatus.USER_NOT_ELIGIBLE).toBe(422);
    expect(api.errorStatus.UPSTREAM).toBe(502);
  });
});
