// The server half of the ports: same-origin fetch to /api/*, every answer parsed with the
// @standby/api schema of its route, every failure turned into a PortError with a code.
import {
  apiErrorSchema,
  demoFamilyResponseSchema,
  feedResponseSchema,
  healthSchema,
  payOrderResponseSchema,
  payQuoteResponseSchema,
  paySendResponseSchema,
  payStatusResponseSchema,
  rateResponseSchema,
} from "@standby/api";
import { PortError, type Ports } from "../ports.ts";

/** What a schema of @standby/api offers; structural, so this module needs no zod import. */
type Schema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type HttpPorts = Pick<
  Ports,
  "health" | "feed" | "rate" | "payQuote" | "payOrder" | "paySend" | "payStatus" | "demoFamily"
>;

/**
 * The PortError for a response that is not 2xx: the envelope's code; without one, UPSTREAM for a
 * 5xx (a proxy or the platform failed before our handler answered) and BAD_RESPONSE otherwise.
 */
export function errorFromResponse(status: number, body: unknown): PortError {
  const envelope = apiErrorSchema.safeParse(body);
  if (envelope.success) return new PortError(envelope.data.error.code, envelope.data.error.message);
  return new PortError(status >= 500 ? "UPSTREAM" : "BAD_RESPONSE", `The server answered ${status} without an error envelope`);
}

async function request<T>(
  send: Fetch,
  schema: Schema<T>,
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await send(
      path,
      body === undefined
        ? undefined
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
  } catch (cause) {
    throw new PortError("NETWORK", cause instanceof Error ? cause.message : String(cause));
  }
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw errorFromResponse(response.status, json);
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new PortError("BAD_RESPONSE", `${path} answered with a body its schema refuses`);
  }
  return parsed.data;
}

export function createHttpPorts(send: Fetch = (input, init) => fetch(input, init)): HttpPorts {
  return {
    health: () => request(send, healthSchema, "/api/health"),
    feed: async (days) => (await request(send, feedResponseSchema, `/api/feed?days=${days}`)).quakes,
    rate: (country) =>
      request(send, rateResponseSchema, `/api/rate?country=${encodeURIComponent(country)}`),
    payQuote: (body) => request(send, payQuoteResponseSchema, "/api/pay/quote", body),
    payOrder: (body) => request(send, payOrderResponseSchema, "/api/pay/order", body),
    paySend: (body) => request(send, paySendResponseSchema, "/api/pay/send", body),
    payStatus: (orderId, paymentXdr) =>
      request(
        send,
        payStatusResponseSchema,
        `/api/pay/${encodeURIComponent(orderId)}${paymentXdr ? `?xdr=${encodeURIComponent(paymentXdr)}` : ""}`,
      ),
    demoFamily: (recipient) => request(send, demoFamilyResponseSchema, "/api/demo/family", { recipient }),
  };
}
