// The error envelope of every route except /api/rpc (server-api.md §3).
import { z } from "zod";

export const errorCodeSchema = z.enum([
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN_ORIGIN",
  "NOT_ALLOWED",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  // `line` contract error names, unchanged (line.md §6): what a simulation of `preview` can return.
  "NotFound",
  "LineClosed",
  "OverLimit",
  "InsufficientLine",
  "StaleRate",
  "UnknownCurrency",
  "CONFLICT",
  "QR_INVALID",
  "USER_NOT_ELIGIBLE",
  "SPEND_MISMATCH",
  "XDR_MISMATCH",
  "UPSTREAM",
  "INTERNAL",
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** The HTTP status the server sends with each code. */
export const errorStatus: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN_ORIGIN: 403,
  NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  NotFound: 409,
  LineClosed: 409,
  OverLimit: 409,
  InsufficientLine: 409,
  StaleRate: 409,
  UnknownCurrency: 409,
  CONFLICT: 409,
  QR_INVALID: 422,
  USER_NOT_ELIGIBLE: 422,
  SPEND_MISMATCH: 409,
  XDR_MISMATCH: 409,
  UPSTREAM: 502,
  INTERNAL: 500,
};

/** `message` is English text for logs; the web picks its own text by `code`. */
export const apiErrorSchema = z.object({
  error: z.object({ code: errorCodeSchema, message: z.string() }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
