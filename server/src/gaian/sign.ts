// Request signing for Gaian v2. This recipe passed Gaian's signature check in live calls.
import { createHmac } from "node:crypto";

/**
 * The body as Gaian signs it: compact JSON with the top-level keys in alphabetical order,
 * "" when there is no body. The very same string must go on the wire.
 */
export function canonicalBody(body: Record<string, unknown> | undefined): string {
  if (body === undefined) return "";
  return JSON.stringify(Object.fromEntries(Object.keys(body).sort().map((key) => [key, body[key]])));
}

type SignInput = {
  apiKey: string;
  apiSecret: string;
  method: "GET" | "POST";
  path: string;
  /** Raw query string without "?"; "" when there is none. */
  query: string;
  /** Output of canonicalBody. */
  body: string;
  /** Unix seconds. */
  timestamp: number;
};

/** base64(HMAC-SHA256(secret, message)) in the URL-safe alphabet, with the "=" padding kept. */
export function sign({ apiKey, apiSecret, method, path, query, body, timestamp }: SignInput): string {
  const message = `${apiKey}${method}${path}${query}${body}${timestamp}`;
  // Not digest("base64url"): it drops the padding, and Gaian then answers 401.
  return createHmac("sha256", apiSecret).update(message).digest("base64").replaceAll("+", "-").replaceAll("/", "_");
}
