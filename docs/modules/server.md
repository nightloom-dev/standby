# server

**Purpose.** Everything the browser may not do itself: the testnet RPC proxy now; watchers, Gaian, payout and the relay later. No secret leaves this module.

**Entry.** `server/src/index.ts` exports `handle(request: Request): Promise<Response>` and `createHandler(deps)` (the same router with the RPC call, the contract ids, the allowed origin and the relay's key and `fetch` injected, used by tests). Two callers: the Vercel function `api/[...route].ts` and the dev runner `server/dev.ts` (`npm run dev -w server`, port 8787).

**Routes so far.**

| Route | Answer |
| --- | --- |
| `GET /api/health` | `{ network: "testnet", latestLedger, line, quakeRegistry, settlementUsdc }` (`Health` of `packages/api`). `latestLedger` is a live `getLatestLedger` call. The contract ids come from `deployments/testnet.json` and are `null` until that file exists. `settlementUsdc` is `null` until the payout module reads the balance. `502 UPSTREAM` when the RPC does not answer. |
| `POST /api/rpc` | JSON-RPC pass-through to `STELLAR_RPC_URL` (default: the public testnet RPC). Forwarded methods: `getEvents`, `getFeeStats`, `getHealth`, `getLatestLedger`, `getLedgerEntries`, `getLedgers`, `getNetwork`, `getTransaction`, `getTransactions`, `getVersionInfo`, `simulateTransaction`. Any other method, `sendTransaction` included, gets `403`; a batch gets `400`; an upstream failure gets `502`. All three carry a JSON-RPC `error` object. |

| `POST /api/send` | The fee relay for passkey transactions: write allow-list, then OpenZeppelin Channels testnet. See [relay.md](relay.md). |

Other errors are `{ error: { code, message } }` with `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED`, `403 FORBIDDEN_ORIGIN` or `500 INTERNAL`.

**Origin check.** Every `POST` must carry `Origin` equal to `ALLOWED_ORIGIN`, checked before the body is read. With `ALLOWED_ORIGIN` unset every `POST` is refused; the dev runner sets it to the Vite origin `http://localhost:5173`.


**Sub-modules.**
- `src/rpc-proxy/`: the allow-list (`ALLOWED_METHODS`, `checkRpcRequest`), the upstream client (`createRpcSend`, type `RpcSend`) and the route (`proxyRpc`). Health uses the same `RpcSend`.
- `src/relay/`: the write allow-list (`checkSend`) and the Channels call (`relaySend`).

**Import rules.**
- Relative imports carry the `.ts` extension. Node runs the dev runner without a build step, and `rewriteRelativeImportExtensions` turns them into `.js` when Vercel compiles the function.
- Import `packages/api` by relative path (`../../packages/api/src/index.ts`), not by package name: on Vercel each `.ts` file becomes a `.js` file in place, so the package's `exports` entry would point at a file that is not there.
