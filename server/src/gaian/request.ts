// One signed HTTP call to the Gaian sandbox, and the mapping of its answer to data or a GaianError.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canonicalBody, sign } from "./sign.ts";

/** INV-1: the sandbox, a constant. No option and no env variable changes it. */
export const GAIAN_BASE_URL = "https://sandbox.gaian.network";

// The hosting function's own limit is short, so a slow call must fail early.
const TIMEOUT_MS = 10_000;
// Gaian's firewall answers 403 "error code: 1010" to the default name of an HTTP client.
const USER_AGENT = "standby-server/1.0";
const GATEWAY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);
const NO_ANSWER_IN_TIME = `Gaian did not answer within ${TIMEOUT_MS / 1000} s`;
const REQUEST_FAILED = "The request to Gaian failed";

export class GaianError extends Error {
  override readonly name = "GaianError";
  /** HTTP status of Gaian's answer; 0 when no answer arrived (network failure or timeout); 400 for an id refused before sending. */
  readonly status: number;
  /** Gaian's error code when the answer carried one, for example "QR_INVALID". */
  readonly code: string | undefined;
  /** True when Gaian itself did not answer: no response, or 502/503/504. Such a call may be repeated. */
  readonly retryable: boolean;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = status === 0 || GATEWAY_STATUSES.has(status);
  }
}

export type GaianOptions = {
  apiKey: string;
  apiSecret: string;
  fetch?: typeof fetch;
  /** Epoch milliseconds; defaults to Date.now. */
  now?: () => number;
  /** Value of X-Request-ID, called once per request; defaults to a random UUID. */
  requestId?: () => string;
};

type Extra = {
  query?: Record<string, string | undefined>;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
};

type Send = <T>(schema: z.ZodType<T>, method: "GET" | "POST", path: string, extra?: Extra) => Promise<T>;

// Both envelopes at once: payment API { success, requestId, data | error }, user API
// { requestId, data } with flat { message } errors. Unknown fields are ignored, null counts as absent.
const envelopeSchema = z.object({
  success: z.boolean().nullish(),
  data: z.unknown().optional(),
  message: z.string().nullish(),
  error: z.object({ code: z.string().nullish(), message: z.string().nullish() }).nullish(),
});
const ENVELOPE_KEYS: ReadonlySet<string> = new Set(["success", "requestId", "data", "message", "error"]);

/** The data has a field of its own, not only envelope fields such as a lone `message`. */
const hasOwnField = (data: unknown): boolean =>
  typeof data === "object" && data !== null && Object.keys(data).some((key) => !ENVELOPE_KEYS.has(key));

function parse<T>(schema: z.ZodType<T>, status: number, text: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined; // an empty body or a gateway's plain text
  }
  const envelope = envelopeSchema.safeParse(json);
  // No "data" key: the body itself is the data (the docs disagree on create user: data.userId or a bare { userId }).
  const payload = envelope.data?.data ?? json;
  // A 2xx counts as a failure too when it carries an error, says success: false or holds nothing but a message.
  const failed = !envelope.success || envelope.data.success === false || envelope.data.error != null || !hasOwnField(payload);
  if (status < 200 || status > 299 || failed) {
    const failure = envelope.data;
    const fallback = `Gaian answered HTTP ${status}: ${text.trim().slice(0, 200) || "an empty body"}`;
    throw new GaianError(status, failure?.error?.message ?? failure?.message ?? fallback, failure?.error?.code ?? undefined);
  }
  const data = schema.safeParse(payload);
  if (!data.success) {
    throw new GaianError(status, `Gaian answered with an unexpected shape: ${z.prettifyError(data.error)}`);
  }
  return data.data;
}

export function createSend(options: GaianOptions): Send {
  const { apiKey, apiSecret, fetch: doFetch = fetch, now = Date.now, requestId = randomUUID } = options;
  return async (schema, method, path, extra = {}) => {
    const given = Object.entries(extra.query ?? {}).filter((pair): pair is [string, string] => pair[1] !== undefined);
    const query = new URLSearchParams(given).toString();
    const body = canonicalBody(extra.body);
    const timestamp = Math.floor(now() / 1000);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "X-Gaian-Key": apiKey,
      "X-Gaian-Signature": sign({ apiKey, apiSecret, method, path, query, body, timestamp }),
      "X-Gaian-Timestamp": String(timestamp),
      "X-Request-ID": requestId(),
      ...extra.headers,
    };
    if (method === "POST") headers["Content-Type"] = "application/json";
    // Gaian needs a length on a POST with no body too. fetch computes it when there is a body.
    if (method === "POST" && body === "") headers["Content-Length"] = "0";

    let status: number;
    let text: string;
    try {
      const response = await doFetch(`${GAIAN_BASE_URL}${path}${query && `?${query}`}`, {
        method,
        headers,
        body: body === "" ? undefined : body,
        // A redirect would carry the signed headers to wherever it points.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      text = await response.text();
    } catch (cause) {
      // Only the name, never the message or the error itself: for a header value with a control
      // character undici's message quotes the value, and that value is the key.
      const name = cause instanceof Error ? cause.name : typeof cause;
      console.error("gaian: the request failed", name);
      throw new GaianError(0, name === "TimeoutError" ? NO_ANSWER_IN_TIME : REQUEST_FAILED);
    }
    return parse(schema, status, text);
  };
}
