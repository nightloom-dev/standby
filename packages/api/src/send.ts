// POST /api/send: the body the smart-account-kit relayer client sends (server-api.md §6).
import { z } from "zod";

const base64Xdr = z.base64().min(1);

export const sendRequestSchema = z.union([
  // A `HostFunction` and its `SorobanAuthorizationEntry` list.
  z.strictObject({ func: base64Xdr, auth: z.array(base64Xdr) }),
  // A signed `TransactionEnvelope`: parsed so the relay can refuse it with 403 (server-api.md §6).
  z.strictObject({ xdr: base64Xdr }),
]);
export type SendRequest = z.infer<typeof sendRequestSchema>;
