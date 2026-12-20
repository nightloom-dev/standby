// GET /api/rate and the pay flow /api/pay/* (server-api.md §7). The module's only entry; see
// docs/modules/payout.md. Each handler answers a Response; only an unexpected failure is thrown.
import { z } from "zod";
import {
  errorStatus,
  payOrderRequestSchema,
  payQuoteRequestSchema,
  payQuoteResponseSchema,
  paySendRequestSchema,
  payStatusQuerySchema,
  rateQuerySchema,
  rateResponseSchema,
  type PayOrderResponse,
  type PayQuoteResponse,
  type RateResponse,
} from "../../../packages/api/src/index.ts";
import { GaianError } from "../gaian/index.ts";
import type { Flow, GaianPort, PayoutDeps } from "./deps.ts";
import { fromGaian, orNotFound, orUpstream, PayoutError } from "./errors.ts";
import { paySend } from "./send.ts";
import { payStatus } from "./status.ts";
import { toStroops } from "./stroops.ts";
import { checkPaymentXdr } from "./xdr.ts";

export { chainNotDeployed } from "./chain.ts";
export type { ChainPort, ChainShare, PreviewError, SpendStatus, SpentEvent, TransactionEvents, TransferEvent } from "./chain.ts";
export type { GaianPort, PayoutDeps } from "./deps.ts";
export { createSettlementSigner, type SettlementSigner, type SettlementKey } from "./settlement.ts";
export { createPaymentRpc, type PaymentRpc } from "./submit.ts";

export type Payout = {
  /** GET /api/rate; `query` is the URL's query as an object. */
  rate(query: unknown): Promise<Response>;
  /** POST /api/pay/quote, /order and /send; `body` is the parsed JSON body, whatever it is. */
  quote(body: unknown): Promise<Response>;
  order(body: unknown): Promise<Response>;
  send(body: unknown): Promise<Response>;
  /** GET /api/pay/:orderId; `query` is the URL's query as an object. */
  status(orderId: string, query?: unknown): Promise<Response>;
};

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new PayoutError("BAD_REQUEST", z.prettifyError(parsed.error));
  return parsed.data;
}

/** The answer as JSON, or the error envelope of server-api.md §3 for a failure the module knows. */
async function respond(run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (cause) {
    const failure = cause instanceof GaianError ? fromGaian(cause) : cause;
    if (!(failure instanceof PayoutError)) throw cause; // the router logs it and answers 500 INTERNAL
    const { code, message } = failure;
    return Response.json({ error: { code, message } }, { status: errorStatus[code] });
  }
}

export function createPayout(deps: PayoutDeps): Payout {
  const { chain, payments, sign } = deps;

  function gaian(): GaianPort {
    if (!deps.gaian) throw new PayoutError("INTERNAL", "GAIAN_API_KEY or GAIAN_API_SECRET is not set");
    return deps.gaian;
  }

  /** Refuses before the first deploy: without the public ids there is nothing to check a payment against. */
  async function flow(): Promise<Flow> {
    const { line, usdcSac, settlement } = await deps.deployment();
    if (!line || !usdcSac || !settlement) {
      throw new PayoutError("INTERNAL", "deployments/testnet.json has no line, usdcSac or settlement id: the contracts are not deployed");
    }
    return { gaian: gaian(), chain, payments, sign, terms: { line, usdcSac, settlement }, nowMs: (deps.now ?? Date.now)() };
  }

  async function rate(query: unknown): Promise<RateResponse> {
    const { country } = parse(rateQuerySchema, query);
    const rates = await gaian().rate(country);
    // The fields of a rate entry are unverified (gaian.md): `currency` or `fiatCurrency`, `rate` or
    // `exchangeRate`. An entry is taken by its country, or alone when it names none.
    const entry = rates.find((one) => one.country === country) ?? (rates.length === 1 && rates[0]?.country === undefined ? rates[0] : undefined);
    const answer = rateResponseSchema.safeParse({
      country,
      fiatCurrency: entry?.fiatCurrency ?? entry?.currency,
      exchangeRate: String(entry?.exchangeRate ?? entry?.rate),
    });
    if (!answer.success) throw new PayoutError("UPSTREAM", `Gaian sent no rate for ${country} in a shape this server reads`);
    return answer.data;
  }

  async function quote(body: unknown): Promise<PayQuoteResponse> {
    const { lineId, qrString, fiatAmount } = parse(payQuoteRequestSchema, body);
    const amount = Number(fiatAmount);
    if (!(amount > 0 && Number.isFinite(amount))) throw new PayoutError("BAD_REQUEST", "fiatAmount must be above zero");
    if (!deps.gaianUserId) throw new PayoutError("INTERNAL", "GAIAN_USER_ID is not set");
    const { gaian, terms } = await flow();

    const qr = await gaian.parseQr({ qrString });
    if (!qr.isValid) throw new PayoutError("QR_INVALID", "Gaian does not accept this QR string");
    if (!qr.country) throw new PayoutError("UPSTREAM", "Gaian parsed the QR but named no country");
    const quoted = await gaian.quote({ qrString, amount, country: qr.country, userId: deps.gaianUserId, fromAddress: terms.settlement });
    const amountStroops = toStroops(quoted.settlementAmount);
    if (amountStroops === null || amountStroops <= 0n) {
      throw new PayoutError("UPSTREAM", "Gaian quoted a settlementAmount that is not a positive amount in whole stroops");
    }

    // AC-09, AC-11: a contract error ends the flow here, before any Gaian order exists.
    const preview = await chain.preview(lineId, amountStroops).catch(orUpstream("Simulating line.preview"));
    if (!preview.ok) throw new PayoutError(preview.error, `line.preview answered ${preview.error}`);

    const answer = payQuoteResponseSchema.safeParse({
      quoteId: quoted.quoteId,
      expiresAtMs: quoted.expiresAt,
      country: qr.country,
      fiatCurrency: quoted.fiatCurrency,
      fiatAmount: quoted.fiatAmount,
      beneficiaryName: qr.beneficiaryName ?? null,
      exchangeRate: quoted.exchangeRate,
      protocolFeeUsd: quoted.protocolFeeUsd,
      minimumFeeUsd: quoted.minimumFeeUsd,
      settlementAmount: quoted.settlementAmount,
      amountStroops: String(amountStroops),
      shares: preview.shares.map(({ payer, amount, fair }) => ({ payer, amount: String(amount), fair: String(fair) })),
    });
    if (!answer.success) throw new PayoutError("UPSTREAM", `Gaian's quote does not fit the API: ${z.prettifyError(answer.error)}`);
    return answer.data;
  }

  async function order(body: unknown): Promise<PayOrderResponse> {
    const { quoteId, simulate } = parse(payOrderRequestSchema, body);
    const { gaian, sign, terms, nowMs } = await flow();
    const placed = await gaian.placeOrder({ quoteId, sandboxOutcome: simulate }).catch(orNotFound("quote"));
    // Nothing is signed here. An order whose transaction would fail the INV-9 checks of
    // /api/pay/send is refused now, before mom signs the spend and while no money has moved.
    // Gaian sends the XDR with this answer only: the web carries it, sealed to this order, to
    // /api/pay/send and the status poll, so a caller cannot bring an XDR of its own choosing.
    const checked = checkPaymentXdr(placed.encodedTransaction, placed, terms, nowMs);
    if (!checked.ok) throw new PayoutError("UPSTREAM", `Gaian's order cannot be paid: ${checked.reason}`);
    const { settlementAmount, amount, xdr } = checked.payment;
    return { orderId: placed.orderId, settlementAmount, amountStroops: String(amount), paymentXdr: sign.seal(placed.orderId, xdr) };
  }

  return {
    rate: (query) => respond(() => rate(query)),
    quote: (body) => respond(() => quote(body)),
    order: (body) => respond(() => order(body)),
    send: (body) =>
      respond(async () => {
        const request = parse(paySendRequestSchema, body);
        return paySend(await flow(), request);
      }),
    status: (orderId, query = {}) =>
      respond(async () => {
        const { xdr } = parse(payStatusQuerySchema, query);
        return payStatus(await flow(), orderId, xdr);
      }),
  };
}
