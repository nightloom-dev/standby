// The one failure type of the payout module, and the mapping of Gaian's failures (server-api.md §3).
import type { ErrorCode } from "../../../packages/api/src/index.ts";
import { GaianError } from "../gaian/index.ts";

/** A failure the route answers with `code`. `message` is fixed English text for logs and never holds a secret. */
export class PayoutError extends Error {
  override readonly name = "PayoutError";
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const GAIAN_CODES = ["QR_INVALID", "USER_NOT_ELIGIBLE", "CONFLICT"] as const;

/**
 * The three Gaian codes of §3 keep their name. A 400 BAD_REQUEST is an id the Gaian client refused
 * before sending: the caller's input, so BAD_REQUEST. Every other Gaian failure is UPSTREAM.
 */
export function fromGaian(error: GaianError): PayoutError {
  if (error.status === 400 && error.code === "BAD_REQUEST") return new PayoutError("BAD_REQUEST", `Gaian: ${error.message}`);
  const code = GAIAN_CODES.find((known) => known === error.code) ?? "UPSTREAM";
  return new PayoutError(code, `Gaian: ${error.message}`);
}

/**
 * For calls that name a quote or an order: Gaian's "no such thing" (HTTP 404 or the code NOT_FOUND)
 * becomes NOT_FOUND. Any other failure is thrown on unchanged.
 */
export const orNotFound =
  (what: string) =>
  (cause: unknown): never => {
    if (cause instanceof GaianError && (cause.status === 404 || cause.code === "NOT_FOUND")) {
      throw new PayoutError("NOT_FOUND", `Gaian knows no such ${what}`);
    }
    throw cause;
  };

/** A failed chain or RPC call is UPSTREAM; a PayoutError passes through. */
export const orUpstream =
  (what: string) =>
  (cause: unknown): never => {
    if (cause instanceof PayoutError) throw cause;
    throw new PayoutError("UPSTREAM", `${what} failed: ${cause instanceof Error ? cause.message : String(cause)}`);
  };
