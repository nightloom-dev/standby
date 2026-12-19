// The server's only entry: handle(Request) → Response. The Vercel function and the dev
// runner both call it. Routes so far: GET /api/health, POST /api/rpc.
import { readFile } from "node:fs/promises";
// Relative path, not the package name: the Vercel Node builder compiles each .ts file to
// .js in place, so a package whose "exports" points at a .ts file does not load there.
import type { HealthResponse } from "../../packages/api/src/index.ts";
import { createRpcSend, DEFAULT_RPC_URL, proxyRpc, type RpcSend } from "./rpc-proxy/index.ts";

type ContractIds = HealthResponse["contracts"];

export type Deps = {
  rpc: RpcSend;
  contractIds: () => Promise<ContractIds>;
};

const DEPLOYMENTS_FILE = new URL("../../deployments/testnet.json", import.meta.url);

/** Public contract ids from deployments/testnet.json; all null until the first deploy writes it. */
async function readContractIds(): Promise<ContractIds> {
  let ids: Record<string, unknown> = {};
  try {
    ids = JSON.parse(await readFile(DEPLOYMENTS_FILE, "utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
  const id = (key: string): string | null => {
    const value = ids[key];
    return typeof value === "string" ? value : null;
  };
  return { line: id("line"), quakeRegistry: id("quakeRegistry") };
}

function errorResponse(status: number, code: string, message: string): Response {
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
    return errorResponse(502, "RPC_UNAVAILABLE", reason);
  }
  const body: HealthResponse = {
    network: "testnet",
    latestLedger: ledger,
    contracts: await deps.contractIds(),
    // ponytail: always null. Reading the settlement account's USDC trustline needs the
    // Stellar SDK, which arrives with server/payout; fill it in there.
    settlementUsdc: null,
  };
  return Response.json(body);
}

type Route = { method: string; run: (request: Request) => Promise<Response> };

export function createHandler(deps: Deps): (request: Request) => Promise<Response> {
  const routes: Record<string, Route> = {
    "/api/health": { method: "GET", run: () => health(deps) },
    "/api/rpc": { method: "POST", run: (request) => proxyRpc(request, deps.rpc) },
  };
  return async (request) => {
    const { pathname } = new URL(request.url);
    const route = routes[pathname];
    if (!route) return errorResponse(404, "NOT_FOUND", `No route for ${pathname}`);
    if (request.method !== route.method) {
      return errorResponse(405, "METHOD_NOT_ALLOWED", `${pathname} accepts ${route.method} only`);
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
  rpc: createRpcSend(process.env.STELLAR_RPC_URL ?? DEFAULT_RPC_URL),
  contractIds: readContractIds,
});
