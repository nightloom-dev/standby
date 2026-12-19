// POST /api/rpc: JSON-RPC pass-through to the Stellar testnet RPC.
// Only read and simulate methods are forwarded (INV-3). Writes go through /api/send.

export const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";

export const ALLOWED_METHODS: ReadonlySet<string> = new Set([
  "getEvents",
  "getFeeStats",
  "getHealth",
  "getLatestLedger",
  "getLedgerEntries",
  "getLedgers",
  "getNetwork",
  "getTransaction",
  "getTransactions",
  "getVersionInfo",
  "simulateTransaction",
]);

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  method: string;
  params?: unknown;
};

/** Sends one JSON-RPC request upstream and resolves with the parsed JSON-RPC response. */
export type RpcSend = (request: JsonRpcRequest) => Promise<unknown>;

export function createRpcSend(url: string): RpcSend {
  return async (request) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`RPC answered HTTP ${response.status}`);
    return response.json();
  };
}

export type RpcCheck =
  | { ok: true; request: JsonRpcRequest }
  | { ok: false; status: 400 | 403; id: JsonRpcId; code: number; message: string };

/** Decides whether a parsed request body may be forwarded. Batches are rejected whole. */
export function checkRpcRequest(body: unknown): RpcCheck {
  if (Array.isArray(body)) {
    return { ok: false, status: 400, id: null, code: -32600, message: "Batch requests are not supported" };
  }
  if (typeof body !== "object" || body === null) {
    return { ok: false, status: 400, id: null, code: -32600, message: "Invalid request" };
  }
  const { jsonrpc, id, method, params } = body as Record<string, unknown>;
  const hasId = typeof id === "string" || typeof id === "number" || id === null;
  if (jsonrpc !== "2.0" || typeof method !== "string" || !hasId) {
    return { ok: false, status: 400, id: hasId ? id : null, code: -32600, message: "Invalid request" };
  }
  if (!ALLOWED_METHODS.has(method)) {
    return { ok: false, status: 403, id, code: -32601, message: `Method not allowed: ${method}` };
  }
  return { ok: true, request: { jsonrpc, id, method, params } };
}

function rpcError(status: number, id: JsonRpcId, code: number, message: string): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status });
}

export async function proxyRpc(request: Request, send: RpcSend): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rpcError(400, null, -32700, "Parse error");
  }
  const check = checkRpcRequest(body);
  if (!check.ok) return rpcError(check.status, check.id, check.code, check.message);
  try {
    return Response.json(await send(check.request));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return rpcError(502, check.request.id, -32603, `RPC upstream failed: ${reason}`);
  }
}
