// The server's only entry: handle(Request) → Response. The Vercel function and the dev
// runner both call it. Routes so far: GET /api/health, POST /api/rpc, POST /api/send,
// GET /api/feed, POST /api/watch/tick, GET /api/rate, POST /api/pay/quote, /api/pay/order,
// /api/pay/send, GET /api/pay/:orderId.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
// Relative path, not the package name: the Vercel Node builder compiles each .ts file to
// .js in place, so a package whose "exports" points at a .ts file does not load there.
import { feedQuerySchema, type ErrorCode, type Health } from "../../packages/api/src/index.ts";
import { createFeed } from "./feed/index.ts";
import { createGaian } from "./gaian/index.ts";
import { chainNotDeployed, createPaymentRpc, createPayout, createSettlementSigner, type PayoutDeps } from "./payout/index.ts";
import { relaySend, type RelayDeps, type SendAllowList } from "./relay/index.ts";
import { createRpcSend, DEFAULT_RPC_URL, proxyRpc, type RpcSend } from "./rpc-proxy/index.ts";
import { tick, UpstreamError, type WatchDeps } from "./watch/index.ts";

type ContractIds = Pick<Health, "line" | "quakeRegistry">;

export type Deps = WatchDeps & {
  rpc: RpcSend;
  /** ALLOWED_ORIGIN: the one origin whose POST requests are accepted (server-api.md §2). Unset accepts none. */
  allowedOrigin: string | undefined;
  /** TICK_TOKEN. Unset, the tick route refuses every call. */
  tickToken: string | undefined;
  contractIds: () => Promise<ContractIds>;
  relay: RelayDeps;
  payout: PayoutDeps;
};

const DEPLOYMENTS_FILE = new URL("../../deployments/testnet.json", import.meta.url);

/** The public ids the server uses from deployments/testnet.json; all null until the first deploy writes it. */
export async function readDeployment(
  file: URL = DEPLOYMENTS_FILE,
): Promise<ContractIds & SendAllowList & { usdcSac: string | null; settlement: string | null }> {
  let ids: Record<string, unknown> = {};
  try {
    ids = JSON.parse(await readFile(file, "utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
  const id = (value: unknown): string | null => (typeof value === "string" ? value : null);
  const smartAccount = ids.smartAccount as { accountWasmHash?: unknown; webauthnVerifier?: unknown } | undefined;
  return {
    line: id(ids.line),
    quakeRegistry: id(ids.quakeRegistry),
    accountWasmHash: id(smartAccount?.accountWasmHash),
    webauthnVerifier: id(smartAccount?.webauthnVerifier),
    usdcSac: id(ids.usdcSac),
    settlement: id(ids.settlement),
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
    // ponytail: always null. `usdc.balance(settlement)` is a chain read, and the chain port of
    // server/payout has no implementation before the contracts and bindings exist; fill it in then.
    settlementUsdc: null,
  };
  return Response.json(body);
}

async function send(request: Request, deps: Deps): Promise<Response> {
  const result = await relaySend(await request.text(), deps.relay);
  return result.ok ? Response.json(result.answer) : errorResponse(result.status, result.code, result.message);
}

/** Constant-time. Both sides are hashed first, so the comparison does not depend on their lengths. */
function isBearer(header: string | null, token: string | undefined): boolean {
  if (!header || !token) return false;
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${token}`));
}

// `bearer`: the route takes the tick token and no Origin, because a scheduler calls it, not a browser.
type Route = { method: string; bearer?: true; run: (request: Request) => Promise<Response> };

/** GET /api/pay/:orderId, the one path with a parameter: the order id, or undefined for any other path. */
function payOrderId(pathname: string): string | undefined {
  const segment = /^\/api\/pay\/([^/]+)$/.exec(pathname)?.[1];
  try {
    return segment === undefined ? undefined : decodeURIComponent(segment);
  } catch {
    return undefined; // a broken percent-escape names no order
  }
}

export function createHandler(deps: Deps): (request: Request) => Promise<Response> {
  const feed = createFeed(deps);
  const pay = createPayout(deps.payout);
  // A body that is not JSON reaches the route's schema as undefined and is answered 400 there.
  const json = (request: Request): Promise<unknown> => request.json().catch(() => undefined);
  const routes: Record<string, Route> = {
    "/api/health": { method: "GET", run: () => health(deps) },
    "/api/rpc": { method: "POST", run: (request) => proxyRpc(request, deps.rpc) },
    "/api/send": { method: "POST", run: (request) => send(request, deps) },
    "/api/feed": {
      method: "GET",
      run: async (request) => {
        const query = feedQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!query.success) return errorResponse(400, "BAD_REQUEST", z.prettifyError(query.error));
        return Response.json(await feed(query.data.days));
      },
    },
    "/api/watch/tick": { method: "POST", bearer: true, run: async () => Response.json(await tick(deps)) },
    "/api/rate": { method: "GET", run: (request) => pay.rate(Object.fromEntries(new URL(request.url).searchParams)) },
    "/api/pay/quote": { method: "POST", run: async (request) => pay.quote(await json(request)) },
    "/api/pay/order": { method: "POST", run: async (request) => pay.order(await json(request)) },
    "/api/pay/send": { method: "POST", run: async (request) => pay.send(await json(request)) },
  };
  return async (request) => {
    const { pathname } = new URL(request.url);
    const orderId = payOrderId(pathname);
    // A fixed path wins over the parameter, so no order can be named "quote", "order" or "send".
    const route = routes[pathname] ?? (orderId === undefined ? undefined : { method: "GET", run: () => pay.status(orderId) });
    if (!route) return errorResponse(404, "NOT_FOUND", `No route for ${pathname}`);
    if (request.method !== route.method) {
      return errorResponse(405, "METHOD_NOT_ALLOWED", `${pathname} accepts ${route.method} only`);
    }
    // Both checks come before the body is read (server-api.md §2).
    if (route.bearer) {
      if (!isBearer(request.headers.get("authorization"), deps.tickToken)) {
        return errorResponse(401, "UNAUTHORIZED", "The tick needs its Bearer token");
      }
    } else if (route.method === "POST" && request.headers.get("origin") !== deps.allowedOrigin) {
      return errorResponse(403, "FORBIDDEN_ORIGIN", "This origin may not call the API");
    }
    try {
      return await route.run(request);
    } catch (cause) {
      if (cause instanceof UpstreamError) return errorResponse(502, "UPSTREAM", cause.message);
      console.error(cause);
      return errorResponse(500, "INTERNAL", "Internal error");
    }
  };
}

/**
 * ALLOWED_ORIGIN, else on Vercel the project's production domain (the system variable
 * VERCEL_PROJECT_PRODUCTION_URL holds the host name only). Neither set: undefined, every POST is refused.
 */
export function allowedOriginFrom(env: Record<string, string | undefined>): string | undefined {
  if (env.ALLOWED_ORIGIN) return env.ALLOWED_ORIGIN;
  return env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined;
}

const { GAIAN_API_KEY: gaianKey, GAIAN_API_SECRET: gaianSecret } = process.env;

export const handle: (request: Request) => Promise<Response> = createHandler({
  rpc: createRpcSend(process.env.STELLAR_RPC_URL || DEFAULT_RPC_URL),
  // The dev runner sets ALLOWED_ORIGIN to the Vite origin.
  allowedOrigin: allowedOriginFrom(process.env),
  tickToken: process.env.TICK_TOKEN || undefined,
  contractIds: async () => {
    const { line, quakeRegistry } = await readDeployment();
    return { line, quakeRegistry };
  },
  relay: {
    allowList: readDeployment,
    apiKey: process.env.CHANNELS_API_KEY,
    fetch: (input, init) => fetch(input, init),
  },
  fetch,
  now: Date.now,
  // ponytail: always null, so the feed shows nothing confirmed and the tick answers 502. When
  // packages/chain has the registry bindings: build the port from deployments/testnet.json and
  // the two watcher secrets, and keep null while that file names no registry.
  quakeChain: null,
  payout: {
    gaian: gaianKey && gaianSecret ? createGaian({ apiKey: gaianKey, apiSecret: gaianSecret }) : null,
    gaianUserId: process.env.GAIAN_USER_ID || undefined,
    // The contracts are not on testnet and packages/chain does not exist yet: every chain call
    // fails, so the pay routes answer 500 INTERNAL. The bindings replace this one line.
    chain: chainNotDeployed,
    deployment: readDeployment,
    // The payment goes straight to STELLAR_RPC_URL, not through the /api/rpc allow-list.
    payments: createPaymentRpc(createRpcSend(process.env.STELLAR_RPC_URL || DEFAULT_RPC_URL)),
    // The settlement seed is read here, once, and lives only inside the signer.
    sign: createSettlementSigner(process.env.SETTLEMENT_SECRET),
  },
});
