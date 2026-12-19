// POST /api/send: the only way a browser transaction reaches the chain (INV-3).
// A body is checked against the write allow-list (allow.ts, server-api.md §6), then sent to
// OpenZeppelin Channels testnet, which builds the envelope and pays the fee.
import { xdr } from "@stellar/stellar-sdk";
import { isAllowed, isAuthAllowed, type SendAllowList } from "./allow.ts";

export { SEND_FUNCTIONS, type SendAllowList } from "./allow.ts";

/** The URL the Channels client posts to: its base URL plus "/". */
export const CHANNELS_URL = "https://channels.openzeppelin.com/testnet/";

// Channels answers after the ledger closes (its own budget is 30 s). The wallet kit needs the
// hash from that answer, so the wait cannot be skipped.
const CHANNELS_TIMEOUT_MS = 30_000;

export type SendParams = { func: string; auth: string[] };

export type SendFailure = {
  ok: false;
  status: 400 | 403 | 500 | 502;
  code: "BAD_REQUEST" | "NOT_ALLOWED" | "INTERNAL" | "UPSTREAM";
  message: string;
};

export type SendCheck = { ok: true; params: SendParams } | SendFailure;

/** What the smart-account-kit relayer client reads: `success`, then `data.hash`. */
export type SendAnswer = {
  success: true;
  data: { transactionId: string | null; hash: string | null; status: string | null };
};

export type SendResult = { ok: true; answer: SendAnswer } | SendFailure;

export type RelayDeps = {
  allowList: () => Promise<SendAllowList>;
  apiKey: string | undefined;
  fetch: typeof fetch;
};

const malformed = (message: string): SendFailure => ({ ok: false, status: 400, code: "BAD_REQUEST", message });
const refused = (message: string): SendFailure => ({ ok: false, status: 403, code: "NOT_ALLOWED", message });
const upstream = (message: string): SendFailure => ({ ok: false, status: 502, code: "UPSTREAM", message });

const BODY_SHAPE = "Body must be { func, auth }, each value base64 XDR in its canonical form";
const OFF_LIST = "This call is not on the /api/send allow-list";
const BAD_AUTH = "An authorization entry is not one that /api/send forwards with this call";
// The two texts for a request that got no answer. Never the error's own text: for a header value
// with a control character undici's message quotes the value, and that value is the key.
const NO_ANSWER_IN_TIME = `Channels did not answer within ${CHANNELS_TIMEOUT_MS / 1000} s`;
const REQUEST_FAILED = "The request to Channels failed";

/**
 * Decodes base64 XDR and accepts only its canonical encoding, so that the value checked here
 * is the value any other decoder reads from the same string.
 */
function decode<T extends { toXdr(format: "base64"): string }>(input: string, parse: (base64: string) => T): T | null {
  try {
    const value = parse(input);
    return value.toXdr("base64") === input ? value : null;
  } catch {
    return null;
  }
}

/**
 * Decides whether a parsed body may go to Channels. The body must be exactly `{ func, auth }`.
 * Channels takes more parameters (`xdr`, `skipWait`, `fundRelayerId`, `getTransaction`,
 * `management`); none of them passes here.
 */
export function checkSend(body: unknown, allow: SendAllowList): SendCheck {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return malformed(BODY_SHAPE);
  const keys = Object.keys(body).sort().join(",");
  // The kit's sendXdr() body. The kit posts it only with a deployer of its own (deploy-ops.js
  // line 205), which this app does not have, and its auth entries would go unchecked.
  if (keys === "xdr") return refused("/api/send does not relay { xdr }; send { func, auth }");
  if (keys !== "auth,func") return malformed(BODY_SHAPE);

  const { func, auth } = body as Record<string, unknown>;
  if (typeof func !== "string" || !Array.isArray(auth)) return malformed(BODY_SHAPE);
  if (!auth.every((entry): entry is string => typeof entry === "string")) return malformed(BODY_SHAPE);
  const hostFunction = decode(func, (base64) => xdr.HostFunction.fromXdr(base64, "base64"));
  const entries = auth.flatMap((entry) => decode(entry, (base64) => xdr.SorobanAuthorizationEntry.fromXdr(base64, "base64")) ?? []);
  if (!hostFunction || entries.length !== auth.length) return malformed(BODY_SHAPE);
  if (!isAllowed(hostFunction, allow)) return refused(OFF_LIST);
  if (!isAuthAllowed(hostFunction, entries)) return refused(BAD_AUTH);
  return { ok: true, params: { func, auth } };
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

/** Checks a request body and, if it is allowed, submits it through Channels. */
export async function relaySend(bodyText: string, deps: RelayDeps): Promise<SendResult> {
  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return malformed("Body is not JSON");
  }
  const check = checkSend(body, await deps.allowList());
  if (!check.ok) return check;
  if (!deps.apiKey) return { ok: false, status: 500, code: "INTERNAL", message: "CHANNELS_API_KEY is not set" };

  let response: Response;
  let reply: Record<string, unknown> | null;
  try {
    response = await deps.fetch(CHANNELS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${deps.apiKey}` },
      // Built from the checked values. For a body the kit wrote these are the same bytes.
      body: JSON.stringify({ params: check.params }),
      signal: AbortSignal.timeout(CHANNELS_TIMEOUT_MS),
    });
    reply = record(await response.json().catch(() => null));
  } catch (cause) {
    const name = cause instanceof Error ? cause.name : typeof cause;
    console.error("relay: the request to Channels failed", name);
    return upstream(name === "TimeoutError" ? NO_ANSWER_IN_TIME : REQUEST_FAILED);
  }
  const data = record(reply?.data);
  if (!response.ok || reply?.success !== true || !data) {
    const reason = stringOrNull(reply?.error) ?? "no error text";
    return upstream(`Channels answered HTTP ${response.status}: ${reason} (${stringOrNull(data?.code) ?? "no code"})`);
  }
  return {
    ok: true,
    answer: {
      success: true,
      data: {
        transactionId: stringOrNull(data.transactionId),
        hash: stringOrNull(data.hash),
        status: stringOrNull(data.status),
      },
    },
  };
}
