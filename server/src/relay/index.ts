// POST /api/send: the only way a browser transaction reaches the chain (INV-3).
// A body is checked against the write allow-list (server-api.md §6), then sent to OpenZeppelin
// Channels testnet, which builds the envelope and pays the fee.
import { Address, xdr } from "@stellar/stellar-sdk";

/** The URL the Channels client posts to: its base URL plus "/". */
export const CHANNELS_URL = "https://channels.openzeppelin.com/testnet/";

// Channels answers after the ledger closes (its own budget is 30 s). The wallet kit needs the
// hash from that answer, so the wait cannot be skipped.
const CHANNELS_TIMEOUT_MS = 30_000;

/** The `line` functions a browser may call. `settle` and `attest` are signed by the server. */
export const SEND_FUNCTIONS: ReadonlySet<string> = new Set(["create_line", "join", "set_home", "unlock", "spend"]);

/** Public ids from deployments/testnet.json. A null id allows nothing of its kind. */
export type SendAllowList = { line: string | null; accountWasmHash: string | null };

export type SendParams = { func: string; auth: string[] } | { xdr: string };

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

const BODY_SHAPE = "Body must be { func, auth } or { xdr }, each value base64 XDR in its canonical form";
const OFF_LIST = "This call is not on the /api/send allow-list";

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

function isAllowed(func: xdr.HostFunction, allow: SendAllowList): boolean {
  switch (func.type) {
    case "hostFunctionTypeInvokeContract": {
      const { contractAddress, functionName } = func.invokeContract;
      return (
        allow.line !== null &&
        contractAddress.equals(Address.fromString(allow.line).toScAddress()) &&
        SEND_FUNCTIONS.has(functionName.toString())
      );
    }
    case "hostFunctionTypeCreateContract":
    case "hostFunctionTypeCreateContractV2": {
      const { executable } = func.value;
      return (
        allow.accountWasmHash !== null &&
        executable.type === "contractExecutableWasm" &&
        xdr.encodeBytes(executable.wasmHash.toBytes(), "hex") === allow.accountWasmHash.toLowerCase()
      );
    }
    default:
      return false;
  }
}

/** The host function of an envelope that holds exactly one invokeHostFunction operation. */
function onlyHostFunction(envelope: xdr.TransactionEnvelope): xdr.HostFunction | null {
  if (envelope.type !== "envelopeTypeTx") return null;
  const [operation, ...others] = envelope.v1.tx.operations;
  if (!operation || others.length > 0 || operation.body.type !== "invokeHostFunction") return null;
  return operation.body.invokeHostFunctionOp.hostFunction;
}

/**
 * Decides whether a parsed body may go to Channels. The body must be exactly `{ func, auth }`
 * or exactly `{ xdr }`. Channels takes more parameters (`skipWait`, `fundRelayerId`,
 * `getTransaction`, `management`); none of them passes here.
 */
export function checkSend(body: unknown, allow: SendAllowList): SendCheck {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return malformed(BODY_SHAPE);
  const { func, auth, xdr: envelopeXdr } = body as Record<string, unknown>;
  const keys = Object.keys(body).sort().join(",");

  if (keys === "auth,func") {
    if (typeof func !== "string" || !Array.isArray(auth)) return malformed(BODY_SHAPE);
    if (!auth.every((entry): entry is string => typeof entry === "string")) return malformed(BODY_SHAPE);
    const hostFunction = decode(func, (base64) => xdr.HostFunction.fromXdr(base64, "base64"));
    const authDecodes = auth.every((entry) => decode(entry, (base64) => xdr.SorobanAuthorizationEntry.fromXdr(base64, "base64")));
    if (!hostFunction || !authDecodes) return malformed(BODY_SHAPE);
    if (!isAllowed(hostFunction, allow)) return refused(OFF_LIST);
    return { ok: true, params: { func, auth } };
  }

  if (keys === "xdr") {
    if (typeof envelopeXdr !== "string") return malformed(BODY_SHAPE);
    const envelope = decode(envelopeXdr, (base64) => xdr.TransactionEnvelope.fromXdr(base64, "base64"));
    if (!envelope) return malformed(BODY_SHAPE);
    const hostFunction = onlyHostFunction(envelope);
    if (!hostFunction) return refused("The envelope must hold exactly one invokeHostFunction operation");
    if (!isAllowed(hostFunction, allow)) return refused(OFF_LIST);
    return { ok: true, params: { xdr: envelopeXdr } };
  }

  return malformed(BODY_SHAPE);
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
    return upstream(`Channels did not answer: ${cause instanceof Error ? cause.message : String(cause)}`);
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
