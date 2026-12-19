import { describe, expect, it } from "vitest";
import { createGaian, isTerminal, type Gaian, type KycSubmission, type OrderStatus } from "./index.ts";
import { sign } from "./sign.ts";

// Fake credentials and made-up answers in the documented shapes. No test touches the network.
const apiKey = "gaian_pub_test";
const apiSecret = "gaian_secret_test";
const timestamp = 1766140000;
const VIETQR = "00020101021238600010A00000072701300006970407011697040000000000180208QRIBFTTA53037045802VN63047A5B";

type Sent = { url: URL; init: RequestInit; headers: Headers };

/** A client whose fetch records every request and answers each with the same status and body. */
function client(status: number, answer: unknown, extra: { requestId?: () => string } = {}) {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    sent.push({ url: new URL(String(input)), init, headers: new Headers(init.headers) });
    return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status });
  };
  const last = (): Sent => {
    const request = sent.at(-1);
    if (!request) throw new Error("no request was sent");
    return request;
  };
  return { gaian: createGaian({ apiKey, apiSecret, fetch, now: () => timestamp * 1000, ...extra }), sent, last };
}

const payment = (data: unknown) => ({ success: true, requestId: "srv-1", data });
const account = (data: unknown) => ({ requestId: "srv-1", data });

const KYC: KycSubmission = {
  email: "payer@example.com",
  firstName: "Test",
  lastName: "Payer",
  dateOfBirth: "1990-01-31",
  nationality: "US",
  type: "PASSPORT",
  nationalId: "X1234567",
  expiryDate: "2031-01-31",
  addressLine1: "1 Test Street",
  city: "Springfield",
  countryOfResidence: "US",
  occupation: "OCC1",
};
const QUOTE = {
  quoteId: "quo_1",
  fiatAmount: "250000",
  fiatCurrency: "VND",
  settlementAmount: "9.8765432",
  exchangeRate: 25312.5,
  protocolFeeUsd: "0.05",
  minimumFeeUsd: "0.25",
  tenantFeeUsd: "0",
  settlementBaseUsd: "9.58",
  expiresAt: "2026-12-19T10:28:40.000Z",
};
const ORDER = {
  orderId: "ord_1",
  status: 1,
  statusLabel: "awaiting_deposit",
  depositAddress: "GDEPOSIT",
  encodedTransaction: "AAAAAgAAAAA=",
  memo: "ord1memo",
  expiresAt: 1766140120,
  settlementAmount: "9.8765432",
  tokenAddress: "USDC:GISSUER",
  settlementAmountBaseUnits: 98765432,
};
const ORDER_PARSED = { ...ORDER, expiresAt: 1766140120000, settlementAmountBaseUnits: "98765432" };
const RATES = [{ country: "PH", currency: "PHP", rate: "58.12" }];
const PARSED_QR = { isValid: true, country: "VN", qrProvider: "VIETQR", bankBin: "970407", amount: null, currency: "VND" };

describe("signed requests", () => {
  it("reproduces the three signature vectors", async () => {
    const quote = client(200, payment(QUOTE));
    await quote.gaian.quote({ qrString: "QR", amount: 10, userId: "usr_1", fromAddress: "GABC" });
    expect(quote.last().init.body).toBe(
      '{"amount":10,"chainId":148,"fromAddress":"GABC","qrString":"QR","settlementCurrency":"USDC","userId":"usr_1"}',
    );
    expect(quote.last().headers.get("X-Gaian-Signature")).toBe("n9Vg6V6EB9ZrkKx5ZHEnpt0GwI9MeT5LxRIk8SS5a30=");

    const rate = client(200, payment({ rates: RATES }));
    await rate.gaian.rate("PH");
    expect(rate.last().headers.get("X-Gaian-Signature")).toBe("P0y_58qxv4Qmm1sOSEa8yeZE-PVvZ8bu1flB2pYiyGA=");

    const user = client(201, account({ userId: "usr_1" }));
    await user.gaian.createUser();
    expect(user.last().headers.get("X-Gaian-Signature")).toBe("J7J_X83M-dy8Ux4ykVW82QBUH4m46FN7E2l1bUoQ598=");
  });

  it("sends the key, a timestamp in seconds, its own client name, a time limit and follows no redirect", async () => {
    const { gaian, last } = client(200, payment({ rates: RATES }), { requestId: () => "req-7" });
    await gaian.rate("PH");
    expect(last().headers.get("X-Gaian-Key")).toBe(apiKey);
    expect(last().headers.get("X-Request-ID")).toBe("req-7");
    expect(last().headers.get("X-Gaian-Timestamp")).toBe("1766140000");
    expect(last().headers.get("User-Agent")).toMatch(/^standby-server\//);
    expect(last().init.signal).toBeInstanceOf(AbortSignal);
    expect(last().init.redirect).toBe("error");
    expect(JSON.stringify([...last().headers])).not.toContain(apiSecret);
  });

  it("sends a fresh UUID as X-Request-ID on every request", async () => {
    const { gaian, sent } = client(200, payment({ rates: RATES }));
    await gaian.rate("PH");
    await gaian.rate("PH");
    const ids = sent.map((request) => request.headers.get("X-Request-ID"));
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it("sends a POST without a body with Content-Length 0, and a GET with neither body nor length", async () => {
    const post = client(201, account({ userId: "usr_1" }));
    await post.gaian.createUser();
    expect(post.last().init.body).toBeUndefined();
    expect(post.last().headers.get("Content-Length")).toBe("0");

    const get = client(200, payment(ORDER));
    await get.gaian.order("ord_1");
    expect(get.last().init.body).toBeUndefined();
    expect(get.last().headers.has("Content-Length")).toBe(false);
  });

  it("sends x-sandbox-outcome only when asked", async () => {
    const { gaian, last } = client(200, payment(ORDER));
    await gaian.placeOrder({ quoteId: "quo_1" });
    expect(last().headers.has("x-sandbox-outcome")).toBe(false);
    await gaian.placeOrder({ quoteId: "quo_1", sandboxOutcome: "fail" });
    expect(last().headers.get("x-sandbox-outcome")).toBe("fail");
  });
});

type Row = {
  name: string;
  call: (gaian: Gaian) => Promise<unknown>;
  request: string;
  body?: string;
  answer: unknown;
  result: unknown;
};

const rows: Row[] = [
  {
    name: "createUser",
    call: (gaian) => gaian.createUser(),
    request: "POST /api/v2/users",
    answer: account({ userId: "usr_1" }),
    result: { userId: "usr_1" },
  },
  {
    name: "createUser, bare answer",
    call: (gaian) => gaian.createUser(),
    request: "POST /api/v2/users",
    answer: { userId: "usr_1" },
    result: { userId: "usr_1" },
  },
  {
    name: "submitKyc",
    call: (gaian) => gaian.submitKyc("usr_1", KYC),
    request: "POST /api/v2/users/usr_1/kyc",
    body:
      '{"addressLine1":"1 Test Street","city":"Springfield","countryOfResidence":"US","dateOfBirth":"1990-01-31",' +
      '"email":"payer@example.com","expiryDate":"2031-01-31","firstName":"Test","lastName":"Payer",' +
      '"nationalId":"X1234567","nationality":"US","occupation":"OCC1","type":"PASSPORT"}',
    answer: account({ userId: "usr_1", kycStatus: "PROCESSING" }),
    result: { kycStatus: "PROCESSING" },
  },
  {
    name: "markets",
    call: (gaian) => gaian.markets("usr_1"),
    request: "GET /api/v2/users/usr_1/markets",
    answer: account({ userId: "usr_1", markets: { VN: { status: "APPROVED" }, PH: { status: "PENDING", note: "x" } } }),
    result: { VN: { status: "APPROVED" }, PH: { status: "PENDING" } },
  },
  {
    name: "parseQr",
    call: (gaian) => gaian.parseQr({ qrString: VIETQR, country: "VN" }),
    request: "POST /api/v2/parseQr",
    body: `{"country":"VN","qrString":"${VIETQR}"}`,
    answer: payment({ ...PARSED_QR, crc: "7A5B" }),
    result: PARSED_QR,
  },
  {
    name: "quote",
    call: (gaian) =>
      gaian.quote({ qrString: VIETQR, amount: 250000, country: "VN", userId: "usr_1", fromAddress: "GPAYER" }),
    request: "POST /api/v2/quote",
    body:
      `{"amount":250000,"chainId":148,"country":"VN","fromAddress":"GPAYER","qrString":"${VIETQR}",` +
      '"settlementCurrency":"USDC","userId":"usr_1"}',
    answer: payment(QUOTE),
    result: { ...QUOTE, exchangeRate: "25312.5", expiresAt: Date.UTC(2026, 11, 19, 10, 28, 40) },
  },
  {
    name: "placeOrder",
    call: (gaian) => gaian.placeOrder({ quoteId: "quo_1" }),
    request: "POST /api/v2/orders",
    body: '{"quoteId":"quo_1"}',
    answer: payment(ORDER),
    result: ORDER_PARSED,
  },
  {
    name: "verifyOrder",
    call: (gaian) => gaian.verifyOrder("ord_1", "c0ffee"),
    request: "POST /api/v2/orders/ord_1/verify",
    body: '{"transactionHash":"c0ffee"}',
    answer: payment({ orderId: "ord_1", status: 1 }),
    result: { status: 1 },
  },
  {
    name: "order",
    call: (gaian) => gaian.order("ord_1"),
    request: "GET /api/v2/orders/ord_1",
    answer: payment({ orderId: "ord_1", status: 10, statusLabel: "completed", payoutReference: "sim-1" }),
    result: { orderId: "ord_1", status: 10, statusLabel: "completed" },
  },
  {
    name: "rate",
    call: (gaian) => gaian.rate("PH"),
    request: "GET /api/v2/exchange-rate?country=PH",
    answer: payment({ rates: RATES }),
    result: RATES,
  },
  {
    name: "limits",
    call: (gaian) => gaian.limits("usr_1"),
    request: "GET /api/v2/limits/user?userId=usr_1",
    answer: payment({ userId: "usr_1", daily: { limitUsd: "1000", usedUsd: "12.5" } }),
    result: { userId: "usr_1", daily: { limitUsd: "1000", usedUsd: "12.5" } },
  },
  {
    name: "limits for one country",
    call: (gaian) => gaian.limits("usr_1", "PH"),
    request: "GET /api/v2/limits/user?userId=usr_1&country=PH",
    answer: payment({ userId: "usr_1" }),
    result: { userId: "usr_1" },
  },
];

describe("methods", () => {
  it.each(rows)("$name: $request", async ({ call, request, body, answer, result }) => {
    const { gaian, sent, last } = client(200, answer);
    expect(await call(gaian)).toEqual(result);
    expect(sent).toHaveLength(1);
    const { url, init, headers } = last();
    expect(`${init.method} ${url.pathname}${url.search}`).toBe(request);
    expect(url.origin).toBe("https://sandbox.gaian.network");
    expect(init.body).toBe(body);
    expect(headers.get("Content-Type")).toBe(init.method === "POST" ? "application/json" : null);
    // The signature covers exactly the path, the query and the body bytes that were sent.
    const signed = { path: url.pathname, query: url.search.slice(1), body: body ?? "" };
    expect(headers.get("X-Gaian-Signature")).toBe(
      sign({ apiKey, apiSecret, timestamp, method: init.method === "POST" ? "POST" : "GET", ...signed }),
    );
  });

  it("treats null envelope fields on a successful answer as absent", async () => {
    const { gaian } = client(200, { ...payment({ orderId: "ord_1", status: 10 }), error: null, message: null });
    expect(await gaian.order("ord_1")).toEqual({ orderId: "ord_1", status: 10 });
  });

  it("maps an order status outside the table to 99 and stops only at terminal ones", async () => {
    const { gaian } = client(200, payment({ orderId: "ord_1", status: 7 }));
    expect((await gaian.order("ord_1")).status).toBe(99);
    const all: OrderStatus[] = [0, 1, 2, 3, 4, 10, 20, 21, 22, 99];
    expect(all.filter(isTerminal)).toEqual([10, 20, 21, 22]);
  });

  it.each([
    [0, undefined],
    [1, undefined],
    [2, "ORDER_EXPIRED"],
  ])("verifyOrder returns code %i without throwing", async (status, reasonCode) => {
    const { gaian } = client(200, payment({ orderId: "ord_1", status, reasonCode }));
    expect(await gaian.verifyOrder("ord_1", "c0ffee")).toEqual({ status, reasonCode });
  });
});
