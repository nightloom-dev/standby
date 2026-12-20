import { describe, expect, it } from "vitest";
import { payOrderResponseSchema, payQuoteResponseSchema, rateResponseSchema } from "../../../packages/api/src/index.ts";
import { GaianError } from "../gaian/index.ts";
import { AMOUNT, makeDeps, makeWorld, NOW_MS, ORDER_ID, read, sealed, STROOPS } from "./fixtures/world.ts";
import { chainNotDeployed, createPayout, type PayoutDeps, type PreviewError } from "./index.ts";

const world = makeWorld();
const QUOTE = { lineId: 3, qrString: "00020101021127-test-qr", fiatAmount: "575" };

function setup(change: Partial<PayoutDeps> = {}) {
  const deps = makeDeps(world);
  const pay = createPayout({ ...deps, ...change });
  return { ...deps, pay, answer: async (response: Promise<Response>) => read(world, await response) };
}
const gaianFails = (status: number, code?: string) => async (): Promise<never> => {
  throw new GaianError(status, "Gaian said no", code);
};
const failure = (status: number, code: string) => ({ status, body: { error: { code, message: expect.any(String) } } });

describe("POST /api/pay/quote", () => {
  it("answers Gaian's quote with the shares of line.preview", async () => {
    const { pay, answer, gaian, chain } = setup();
    const { status, body } = await answer(pay.quote(QUOTE));
    expect(status).toBe(200);
    expect(payQuoteResponseSchema.parse(body)).toEqual({
      quoteId: "quo_1",
      expiresAtMs: NOW_MS + 120_000,
      country: "PH",
      fiatCurrency: "PHP",
      fiatAmount: "575.00",
      beneficiaryName: "Botica Santos",
      exchangeRate: "58.12",
      protocolFeeUsd: "0.05",
      minimumFeeUsd: "0.25",
      settlementAmount: AMOUNT,
      amountStroops: String(STROOPS),
      shares: world.payers.map((payer, index) => ({ payer, amount: ["40000000", "34567901", "24197531"][index], fair: expect.any(String) })),
    });
    expect(gaian.parseQr).toHaveBeenCalledWith({ qrString: QUOTE.qrString });
    expect(gaian.quote).toHaveBeenCalledWith({
      qrString: QUOTE.qrString,
      amount: 575,
      country: "PH",
      userId: "usr_1",
      fromAddress: world.terms.settlement,
    });
    expect(chain.preview).toHaveBeenCalledWith(3, STROOPS);
  });

  it.each<PreviewError>(["NotFound", "LineClosed", "OverLimit", "UnknownCurrency", "StaleRate", "InsufficientLine"])(
    "stops at the contract error %s, before any Gaian order (AC-09, AC-11)",
    async (error) => {
      const { pay, answer, gaian, chain } = setup();
      chain.preview.mockResolvedValue({ ok: false, error });
      expect(await answer(pay.quote(QUOTE))).toEqual(failure(409, error));
      expect(gaian.placeOrder).not.toHaveBeenCalled();
    },
  );

  it.each<[string, number, string | undefined, number, string]>([
    ["QR_INVALID", 422, "QR_INVALID", 422, "QR_INVALID"],
    ["USER_NOT_ELIGIBLE", 403, "USER_NOT_ELIGIBLE", 422, "USER_NOT_ELIGIBLE"],
    ["CONFLICT", 409, "CONFLICT", 409, "CONFLICT"],
    ["another code", 429, "RATE_LIMITED", 502, "UPSTREAM"],
    ["no code", 500, undefined, 502, "UPSTREAM"],
    ["no answer at all", 0, undefined, 502, "UPSTREAM"],
    // /api/pay/quote names no quote or order, so Gaian's 404 ("User not found") is not NOT_FOUND here.
    ["a 404", 404, "NOT_FOUND", 502, "UPSTREAM"],
  ])("maps Gaian's %s as server-api.md §3 says", async (_name, gaianStatus, gaianCode, status, code) => {
    for (const call of ["parseQr", "quote"] as const) {
      const { pay, answer, gaian, chain } = setup();
      gaian[call].mockImplementation(gaianFails(gaianStatus, gaianCode));
      expect(await answer(pay.quote(QUOTE))).toEqual(failure(status, code));
      expect(chain.preview).not.toHaveBeenCalled();
    }
  });

  it("answers QR_INVALID for a QR Gaian parses as invalid, and UPSTREAM for one without a country", async () => {
    const invalid = setup();
    invalid.gaian.parseQr.mockResolvedValue({ isValid: false });
    expect(await invalid.answer(invalid.pay.quote(QUOTE))).toEqual(failure(422, "QR_INVALID"));
    const nowhere = setup();
    nowhere.gaian.parseQr.mockResolvedValue({ isValid: true, country: null });
    expect(await nowhere.answer(nowhere.pay.quote(QUOTE))).toEqual(failure(502, "UPSTREAM"));
    expect(invalid.gaian.quote).not.toHaveBeenCalled();
    expect(nowhere.gaian.quote).not.toHaveBeenCalled();
  });

  it("answers UPSTREAM for a quote it cannot turn into stroops or into the API's decimals", async () => {
    for (const change of [{ settlementAmount: "9.87654321" }, { settlementAmount: "0" }, { settlementAmount: "1e-7" }, { exchangeRate: "about 58" }]) {
      const { pay, answer, gaian, chain } = setup();
      const quoted = await gaian.quote({ qrString: "", amount: 1, userId: "", fromAddress: "" });
      gaian.quote.mockResolvedValue({ ...quoted, ...change });
      expect(await answer(pay.quote(QUOTE))).toEqual(failure(502, "UPSTREAM"));
      if ("settlementAmount" in change) expect(chain.preview).not.toHaveBeenCalled();
    }
  });

  it("answers BAD_REQUEST for a body outside the schema, before any call", async () => {
    const bodies = [undefined, null, "text", {}, { ...QUOTE, lineId: 0 }, { ...QUOTE, lineId: "3" }, { ...QUOTE, qrString: "" }];
    for (const body of [...bodies, { ...QUOTE, fiatAmount: "0" }, { ...QUOTE, fiatAmount: "0.00" }, { ...QUOTE, fiatAmount: "-5" }, { ...QUOTE, fiatAmount: 575 }]) {
      const { pay, answer, gaian } = setup();
      expect(await answer(pay.quote(body))).toEqual(failure(400, "BAD_REQUEST"));
      expect(gaian.parseQr).not.toHaveBeenCalled();
    }
  });

  it("answers UPSTREAM when the chain cannot be read", async () => {
    const { pay, answer, chain } = setup();
    chain.preview.mockRejectedValue(new Error("RPC answered HTTP 503"));
    expect(await answer(pay.quote(QUOTE))).toEqual(failure(502, "UPSTREAM"));
  });
});

describe("POST /api/pay/order", () => {
  it("places the Gaian order and answers its id and amount in stroops", async () => {
    const { pay, answer, gaian } = setup();
    const { status, body } = await answer(pay.order({ quoteId: "quo_1" }));
    expect(status).toBe(200);
    expect(payOrderResponseSchema.parse(body)).toEqual({
      orderId: ORDER_ID,
      settlementAmount: AMOUNT,
      amountStroops: String(STROOPS),
      paymentXdr: sealed(world, world.transaction().toXDR()),
    });
    expect(gaian.placeOrder).toHaveBeenCalledWith({ quoteId: "quo_1", sandboxOutcome: undefined });
  });

  it("answers the XDR's amount as amountStroops, what the spend must draw, when Gaian's figure is rounded", async () => {
    const { pay, answer, gaian } = setup();
    gaian.placeOrder.mockResolvedValue(world.placed(undefined, { settlementAmount: "9.876543" }));
    expect((await answer(pay.order({ quoteId: "quo_1" }))).body).toMatchObject({ settlementAmount: "9.876543", amountStroops: String(STROOPS) });
  });

  it('passes simulate "fail" on as the sandbox outcome (AC-10)', async () => {
    const { pay, gaian } = setup();
    await pay.order({ quoteId: "quo_1", simulate: "fail" });
    expect(gaian.placeOrder).toHaveBeenCalledWith({ quoteId: "quo_1", sandboxOutcome: "fail" });
  });

  it.each<[string, number, string | undefined, number, string]>([
    ["an unknown quote", 404, "NOT_FOUND", 404, "NOT_FOUND"],
    ["a 404 without a code", 404, undefined, 404, "NOT_FOUND"],
    ["CONFLICT", 409, "CONFLICT", 409, "CONFLICT"],
    ["USER_NOT_ELIGIBLE", 403, "USER_NOT_ELIGIBLE", 422, "USER_NOT_ELIGIBLE"],
    ["anything else", 500, "INTERNAL_ERROR", 502, "UPSTREAM"],
  ])("maps Gaian's %s", async (_name, gaianStatus, gaianCode, status, code) => {
    const { pay, answer, gaian } = setup();
    gaian.placeOrder.mockImplementation(gaianFails(gaianStatus, gaianCode));
    expect(await answer(pay.order({ quoteId: "quo_1" }))).toEqual(failure(status, code));
  });

  it("refuses an order whose transaction the settlement key would not sign, before mom spends", async () => {
    const stray = world.transaction([world.pay({ amount: "9.8765433" })]).toXDR();
    for (const placed of [world.placed(stray), world.placed(undefined, { encodedTransaction: null }), world.placed(undefined, { settlementAmount: null })]) {
      const { pay, answer, gaian } = setup();
      gaian.placeOrder.mockResolvedValue(placed);
      expect(await answer(pay.order({ quoteId: "quo_1" }))).toEqual(failure(502, "UPSTREAM"));
    }
  });

  it("answers BAD_REQUEST for a body outside the schema", async () => {
    for (const body of [undefined, {}, { quoteId: "" }, { quoteId: "quo_1", simulate: "pending" }]) {
      const { pay, answer, gaian } = setup();
      expect(await answer(pay.order(body))).toEqual(failure(400, "BAD_REQUEST"));
      expect(gaian.placeOrder).not.toHaveBeenCalled();
    }
  });
});

describe("GET /api/rate", () => {
  it("answers Gaian's rate for the country, whichever of the two spellings Gaian uses", async () => {
    const { pay, answer, gaian } = setup();
    const first = await answer(pay.rate({ country: "PH" }));
    expect(rateResponseSchema.parse(first.body)).toEqual({ country: "PH", fiatCurrency: "PHP", exchangeRate: "58.12" });
    expect(gaian.rate).toHaveBeenCalledWith("PH");

    gaian.rate.mockResolvedValue([{ country: "VN", fiatCurrency: "VND", exchangeRate: 25312.5 }, { country: "PH", fiatCurrency: "PHP", exchangeRate: 58.12 }]);
    expect((await answer(pay.rate({ country: "PH" }))).body).toEqual({ country: "PH", fiatCurrency: "PHP", exchangeRate: "58.12" });
    gaian.rate.mockResolvedValue([{ currency: "PHP", rate: "58.2" }]);
    expect((await answer(pay.rate({ country: "PH" }))).body).toEqual({ country: "PH", fiatCurrency: "PHP", exchangeRate: "58.2" });
  });

  it("answers UPSTREAM rather than a rate it is not sure of", async () => {
    const lists = [[], [{ country: "VN", currency: "VND", rate: "25312.5" }], [{ currency: "PHP" }], [{ currency: "PHP", rate: "58.1" }, { currency: "VND", rate: "25312.5" }]];
    for (const rates of lists) {
      const { pay, answer, gaian } = setup();
      gaian.rate.mockResolvedValue(rates);
      expect(await answer(pay.rate({ country: "PH" }))).toEqual(failure(502, "UPSTREAM"));
    }
    const down = setup();
    down.gaian.rate.mockImplementation(gaianFails(503));
    expect(await down.answer(down.pay.rate({ country: "PH" }))).toEqual(failure(502, "UPSTREAM"));
  });

  it("answers BAD_REQUEST without a two-letter upper-case country", async () => {
    for (const query of [{}, { country: "ph" }, { country: "PHL" }, undefined]) {
      const { pay, answer, gaian } = setup();
      expect(await answer(pay.rate(query))).toEqual(failure(400, "BAD_REQUEST"));
      expect(gaian.rate).not.toHaveBeenCalled();
    }
  });
});

describe("configuration", () => {
  const SEND = { orderId: ORDER_ID, spendTxHash: "5e".repeat(32), paymentXdr: sealed(world, world.transaction().toXDR()) };
  const routes = (pay: ReturnType<typeof createPayout>) => [pay.quote(QUOTE), pay.order({ quoteId: "quo_1" }), pay.send(SEND), pay.status(ORDER_ID)];

  it("answers INTERNAL on every pay route before the first deploy, and asks Gaian nothing", async () => {
    const { pay, answer, gaian } = setup({ deployment: async () => ({ line: null, usdcSac: null, settlement: null }) });
    for (const response of routes(pay)) expect(await answer(response)).toEqual(failure(500, "INTERNAL"));
    for (const call of Object.values(gaian)) expect(call).not.toHaveBeenCalled();
  });

  it("answers INTERNAL where the chain is needed while the bindings are not wired", async () => {
    const { pay, answer, gaian } = setup({ chain: chainNotDeployed });
    const [quote, order, send, status] = await Promise.all(routes(pay).map(answer));
    expect([quote, send, status]).toEqual(Array(3).fill(failure(500, "INTERNAL")));
    expect(order?.status).toBe(200); // placing an order reads no chain
    expect(gaian.verifyOrder).not.toHaveBeenCalled();
  });

  it("answers INTERNAL without the Gaian keys or the Gaian user", async () => {
    const keyless = setup({ gaian: null });
    for (const response of [...routes(keyless.pay), keyless.pay.rate({ country: "PH" })]) {
      expect(await keyless.answer(response)).toEqual(failure(500, "INTERNAL"));
    }
    const userless = setup({ gaianUserId: undefined });
    expect(await userless.answer(userless.pay.quote(QUOTE))).toEqual(failure(500, "INTERNAL"));
    expect(userless.gaian.parseQr).not.toHaveBeenCalled();
  });

  it("throws what it does not know, so the router logs it and answers 500", async () => {
    const { pay, gaian } = setup();
    gaian.parseQr.mockRejectedValue(new TypeError("a bug"));
    await expect(pay.quote(QUOTE)).rejects.toThrow("a bug");
  });
});
