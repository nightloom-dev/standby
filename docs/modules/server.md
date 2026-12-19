# server

**Purpose.** Everything the browser may not do itself: the testnet RPC proxy, the quake feed and the watchers now; Gaian, payout and the relay later. No secret leaves this module.

**Entry.** `server/src/index.ts` exports `handle(request: Request): Promise<Response>` and `createHandler(deps)` (the same router with everything from outside injected, used by tests: the RPC call, the contract ids, `fetch` for the public feeds, the clock, the relay's key and `fetch`, the chain port `quakeChain` and the tick token). Two callers: the Vercel function `api/[...route].ts` and the dev runner `server/dev.ts` (`npm run dev -w server`, port 8787).

**Deployment ids.** `readDeployment(file?)` reads `line`, `quakeRegistry`, `smartAccount.accountWasmHash` and `smartAccount.webauthnVerifier` from `deployments/testnet.json` (config.md); a missing file or a non-string value gives `null`. `file` defaults to that path; tests pass a temporary file. Health shows the first two, the relay's allow-list uses `line` and the two smart-account ids.

**Time limit.** `vercel.json` gives the API function `maxDuration: 60` (seconds): `/api/send` waits up to 30 s for Channels.

**Routes so far.**

| Route | Answer |
| --- | --- |
| `GET /api/health` | `{ network: "testnet", latestLedger, line, quakeRegistry, settlementUsdc }` (`Health` of `packages/api`). `latestLedger` is a live `getLatestLedger` call. The contract ids come from `deployments/testnet.json` and are `null` until that file exists. `settlementUsdc` is `null` until the payout module reads the balance. `502 UPSTREAM` when the RPC does not answer. |
| `GET /api/feed?days=N` | `FeedResponse`: the USGS events of the last `N` days (1 to 7, default 7) with their agreeing EMSC reading and their state in `quake-registry`. `400 BAD_REQUEST` for another `days`. `502 UPSTREAM` when USGS or the registry read fails. See [feed.md](feed.md). |
| `POST /api/watch/tick` | `TickResponse`: what this tick attested, confirmed and failed to attest. Needs the Bearer token, takes no body. `502 UPSTREAM` when USGS or the registry fails, and always while no registry is deployed, which is the case until `packages/chain` has the bindings. See [watch.md](watch.md). |
| `POST /api/rpc` | JSON-RPC pass-through to `STELLAR_RPC_URL` (default: the public testnet RPC). Forwarded methods: `getEvents`, `getFeeStats`, `getHealth`, `getLatestLedger`, `getLedgerEntries`, `getLedgers`, `getNetwork`, `getTransaction`, `getTransactions`, `getVersionInfo`, `simulateTransaction`. Any other method, `sendTransaction` included, gets `403`; a batch gets `400`; an upstream failure gets `502`. All three carry a JSON-RPC `error` object. |
| `POST /api/send` | The fee relay for passkey transactions: write allow-list, then OpenZeppelin Channels testnet. See [relay.md](relay.md). |

Other errors are `{ error: { code, message } }` with `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED`, `403 FORBIDDEN_ORIGIN`, `401 UNAUTHORIZED` or `500 INTERNAL`. A route that throws the `UpstreamError` of `src/watch/` is answered with `502 UPSTREAM` and the error's message.

**Origin check.** Every `POST` except the tick must carry `Origin` equal to `ALLOWED_ORIGIN`, checked before the body is read. Unset on Vercel, the origin is the production domain from `VERCEL_PROJECT_PRODUCTION_URL`; with neither set every such `POST` is refused. The dev runner sets it to the Vite origin `http://localhost:5173`.

**Bearer check.** `POST /api/watch/tick` must carry `Authorization: Bearer <TICK_TOKEN>`, exactly; otherwise `401 UNAUTHORIZED`. The comparison is constant-time (`timingSafeEqual` over SHA-256 digests). The route has no Origin check: a scheduler calls it, not a browser. While `TICK_TOKEN` is unset or empty the route refuses every call.

**Sub-modules.**
- `src/rpc-proxy/`: the allow-list (`ALLOWED_METHODS`, `checkRpcRequest`), the upstream client (`createRpcSend`, type `RpcSend`) and the route (`proxyRpc`). Health uses the same `RpcSend`.
- `src/relay/`: the write allow-list (`checkSend`) and the Channels call (`relaySend`).
- `src/watch/`: the tick, the feed loader and the chain port `QuakeChain` ([watch.md](watch.md)).
- `src/feed/`: `createFeed`, the data of `GET /api/feed` ([feed.md](feed.md)).
- `src/quake/`: the pure core under both ([quake.md](quake.md)).

**Import rules.**
- Relative imports carry the `.ts` extension. Node runs the dev runner without a build step, and `rewriteRelativeImportExtensions` turns them into `.js` when Vercel compiles the function.
- Import `packages/api` by relative path (`../../packages/api/src/index.ts`), not by package name: on Vercel each `.ts` file becomes a `.js` file in place, so the package's `exports` entry would point at a file that is not there.
