// The server's only entry: handle(Request) → Response. The Vercel function and the dev
// runner both call it. Routes so far: GET /api/health, POST /api/rpc, POST /api/send.
import { readFile } from "node:fs/promises";
// Relative path, not the package name: the Vercel Node builder compiles each .ts file to
// .js in place, so a package whose "exports" points at a .ts file does not load there.
import type { ErrorCode, Health } from "../../packages/api/src/index.ts";
import { relaySend, type RelayDeps } from "./relay/index.ts";
import { createRpcSend, DEFAULT_RPC_URL, proxyRpc, type RpcSend } from "./rpc-proxy/index.ts";

type ContractIds = Pick<Health, "line" | "quakeRegistry">;

export type Deps = {
  rpc: RpcSend;
  /** ALLOWED_ORIGIN: the one origin whose POST requests are accepted (server-api.md §2). Unset accepts none. */
  allowedOrigin: string | undefined;
  contractIds: () => Promise<ContractIds>;
  relay: RelayDeps;
};

const DEPLOYMENTS_FILE = new URL("../../deployments/testnet.json", import.meta.url);

/** The public ids the server uses from deployments/testnet.json; all null until the first deploy writes it. */
async function readDeployment(): Promise<ContractIds & { accountWasmHash: string | null }> {
  let ids: Record<string, unknown> = {};
  try {
    ids = JSON.parse(await readFile(DEPLOYMENTS_FILE, "utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
  const id = (value: unknown): string | null => (typeof value === "string" ? value : null);
  const smartAccount = ids.smartAccount as { accountWasmHash?: unknown } | undefined;
  return {
    line: id(ids.line),
    quakeRegistry: id(ids.quakeRegistry),
    accountWasmHash: id(smartAccount?.accountWasmHash),
  };
}

function errorResponse(status: number, code: ErrorCode, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

async function latestLedger(rpc: RpcSend): Promise<number> {
  const reply = await rpc({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" });
  const sequence = (reply as { result?: { sequence?: unknown } } | null)?.result?.sequence;
  if (typeof sequence !== "number") throw new Error("getLatestLedger returned no ledger sequence");
  return sequence;
}

async function health(deps: Deps): Promise<Response> {
  let ledger: number;
  try {
    ledger = await latestLedger(deps.rpc);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return errorResponse(502, "UPSTREAM", reason);
  }
  const body: Health = {
    network: "testnet",
    latestLedger: ledger,
    ...(await deps.contractIds()),
    // ponytail: always null. Reading the settlement account's USDC trustline needs the
    // Stellar SDK, which arrives with server/payout; fill it in there.
    settlementUsdc: null,
  };
  return Response.json(body);
}

async function send(request: Request, deps: Deps): Promise<Response> {
  const result = await relaySend(await request.text(), deps.relay);
  return result.ok ? Response.json(result.answer) : errorResponse(result.status, result.code, result.message);
}

type Route = { method: string; run: (request: Request) => Promise<Response> };

export function createHandler(deps: Deps): (request: Request) => Promise<Response> {
  const routes: Record<string, Route> = {
    "/api/health": { method: "GET", run: () => health(deps) },
    "/api/rpc": { method: "POST", run: (request) => proxyRpc(request, deps.rpc) },
    "/api/send": { method: "POST", run: (request) => send(request, deps) },
  };
  return async (request) => {
    const { pathname } = new URL(request.url);
    const route = routes[pathname];
    if (!route) return errorResponse(404, "NOT_FOUND", `No route for ${pathname}`);
    if (request.method !== route.method) {
      return errorResponse(405, "METHOD_NOT_ALLOWED", `${pathname} accepts ${route.method} only`);
    }
    // Before the body is read. Every POST route so far; the tick route will check its token instead.
    if (route.method === "POST" && request.headers.get("origin") !== deps.allowedOrigin) {
      return errorResponse(403, "FORBIDDEN_ORIGIN", "This origin may not call the API");
    }
    try {
      return await route.run(request);
    } catch (cause) {
      console.error(cause);
      return errorResponse(500, "INTERNAL", "Internal error");
    }
  };
}

export const handle: (request: Request) => Promise<Response> = createHandler({
  rpc: createRpcSend(process.env.STELLAR_RPC_URL || DEFAULT_RPC_URL),
  // Unset in production means every POST is refused; the dev runner sets the Vite origin.
  allowedOrigin: process.env.ALLOWED_ORIGIN || undefined,
  contractIds: async () => {
    const { line, quakeRegistry } = await readDeployment();
    return { line, quakeRegistry };
  },
  relay: {
    allowList: readDeployment,
    apiKey: process.env.CHANNELS_API_KEY,
    fetch: (input, init) => fetch(input, init),
  },
});
