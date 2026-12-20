# server

**Purpose.** Everything the browser may not do itself: the testnet RPC proxy, the quake feed and the watchers now; Gaian, payout and the relay later. No secret leaves this module.

**Entry.** `server/src/index.ts` exports `handle(request: Request): Promise<Response>` and `createHandler(deps)` (the same router with everything from outside injected, used by tests: the RPC call, the contract ids, `fetch` for the public feeds, the clock, the relay's key and `fetch`, the chain port `quakeChain`, the settlement balance `settlementUsdc` and the tick token). Two callers: the Vercel function `api/[...route].ts` and the dev runner `server/dev.ts` (`npm run dev -w server`, port 8787).

**Deployment ids.** `readDeployment(file?)` reads `line`, `quakeRegistry`, `smartAccount.accountWasmHash` and `smartAccount.webauthnVerifier` from `deployments/testnet.json` (config.md); a missing file or a non-string value gives `null`. `file` defaults to that path; tests pass a temporary file. Health shows the first two, the relay's allow-list uses `line` and the two smart-account ids.

**Time limit.** `vercel.json` gives the API function `maxDuration: 60` (seconds): `/api/send` waits up to 30 s for Channels.

**Routes so far.**

| Route | Answer |
| --- | --- |
| `GET /api/health` | `{ network: "testnet", latestLedger, line, quakeRegistry, settlementUsdc }` (`Health` of `packages/api`). `latestLedger` is a live `getLatestLedger` call. The contract ids come from `deployments/testnet.json` and are `null` until that file exists. `settlementUsdc` is the settlement account's `usdc.balance`, `null` while the deployment names no `usdcSac` or `settlement`. `502 UPSTREAM` when the RPC does not answer. |
| `GET /api/feed?days=N` | `FeedResponse`: the USGS events of the last `N` days (1 to 7, default 7) with their agreeing EMSC reading and their state in `quake-registry`. `400 BAD_REQUEST` for another `days`. `502 UPSTREAM` when USGS or the registry read fails. See [feed.md](feed.md). |
| `POST /api/watch/tick` | `TickResponse`: what this tick attested, confirmed and failed to attest. Needs the Bearer token, takes no body. `502 UPSTREAM` when USGS or the registry fails, and always while the deployment names no `quakeRegistry`. See [watch.md](watch.md). |
| `POST /api/rpc` | JSON-RPC pass-through to `STELLAR_RPC_URL` (default: the public testnet RPC). Forwarded methods: `getEvents`, `getFeeStats`, `getHealth`, `getLatestLedger`, `getLedgerEntries`, `getLedgers`, `getNetwork`, `getTransaction`, `getTransactions`, `getVersionInfo`, `simulateTransaction`. Any other method, `sendTransaction` included, gets `403`; a batch gets `400`; an upstream failure gets `502`. All three carry a JSON-RPC `error` object. |
| `POST /api/send` | The fee relay for passkey transactions: write allow-list, then OpenZeppelin Channels testnet. See [relay.md](relay.md). |
| `GET /api/rate?country=PH` | `RateResponse`: Gaian's exchange rate for the country. `400` without a two-letter upper-case code, `502 UPSTREAM` when Gaian fails. See [payout.md](payout.md). |
| `POST /api/pay/quote` | `PayQuoteResponse`: Gaian `parseQr` and `quote`, then a simulation of `line.preview`; a contract error answers `409` with its name before any order. |
| `POST /api/pay/order` | `PayOrderResponse`: Gaian places the order; an order whose transaction the settlement key would refuse is answered `502` before mom spends. |
| `POST /api/pay/send` | `PaySendResponse`: spend checks (`409 SPEND_MISMATCH`), XDR checks (`409 XDR_MISMATCH`), then the settlement key signs Gaian's transaction unchanged, the server submits it to `STELLAR_RPC_URL` and calls Gaian `verify`. Safe to repeat. |
| `GET /api/pay/:orderId` | `PayStatusResponse`: the Gaian status and the spend on-chain; settles when Gaian completed and our payment landed, refunds when Gaian closed the order and our payment cannot land, or failed the payout after our payment landed (the refund is advanced from the settlement account's float), answers `review` for a cancelled or expired order whose payment landed, or a closed one whose XDR is gone. The one path with a parameter: a fixed path wins over it, and a deeper path is `404`. |
| `POST /api/demo/family` | `DemoFamilyResponse`: seeds a 7-day replay line (15 USDC limit) with the three demo payers (`DEMO_PAYER_SECRETS`, EUR/CAD/GBP) for a judge's `C…` wallet; reuses an existing funded line (ADR-0007). `500 INTERNAL` without deployment or three valid seeds; `502 UPSTREAM` on RPC failure. |

`500 INTERNAL`: on all five without the Gaian keys; on `/api/pay/*` while `deployments/testnet.json` names no `line`, `usdcSac` or `settlement`; on the three that read the chain while the port is `chainNotDeployed` (no `line` or `settlement` in the deployment); when `SETTLEMENT_SECRET` is missing or not a seed, on `order`, `send` and a status poll with `xdr` (they seal or unseal `paymentXdr`); when it is not the key of the deployment's `settlement`, on `send` and on a poll that has to `settle`. The server reads it from its own env (Vercel Production), not from the repository secret of `live-e2e.yml`.

Other errors are `{ error: { code, message } }` with `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED`, `403 FORBIDDEN_ORIGIN`, `401 UNAUTHORIZED` or `500 INTERNAL`. A route that throws the `UpstreamError` of `src/watch/` is answered with `502 UPSTREAM` and the error's message.

**Origin check.** Every `POST` except the tick must carry `Origin` equal to `ALLOWED_ORIGIN`, checked before the body is read. Unset on Vercel, the origin is the production domain from `VERCEL_PROJECT_PRODUCTION_URL`; with neither set every such `POST` is refused. The dev runner sets it to the Vite origin `http://localhost:5173`.

**Bearer check.** `POST /api/watch/tick` must carry `Authorization: Bearer <TICK_TOKEN>`, exactly; otherwise `401 UNAUTHORIZED`. The comparison is constant-time (`timingSafeEqual` over SHA-256 digests). The route has no Origin check: a scheduler calls it, not a browser. While `TICK_TOKEN` is unset or empty the route refuses every call.

**Sub-modules.**
- `src/rpc-proxy/`: the allow-list (`ALLOWED_METHODS`, `checkRpcRequest`), the upstream client (`createRpcSend`, type `RpcSend`) and the route (`proxyRpc`). Health uses the same `RpcSend`.
- `src/relay/`: the write allow-list (`checkSend`) and the Channels call (`relaySend`).
- `src/chain/`: the adapters of `ChainPort` and `QuakeChain` on the `packages/chain` bindings, straight to `STELLAR_RPC_URL`.
- `src/watch/`: the tick, the feed loader and the chain port `QuakeChain` ([watch.md](watch.md)).
- `src/feed/`: `createFeed`, the data of `GET /api/feed` ([feed.md](feed.md)).
- `src/quake/`: the pure core under both ([quake.md](quake.md)).
- `src/payout/`: `/api/rate` and `/api/pay/*`, the settlement key and the chain port `ChainPort` ([payout.md](payout.md)).
- `src/demo/`: `POST /api/demo/family` judge demo-line seeder (`DEMO_PAYER_SECRETS`, ADR-0007).

**Import rules.**
- Relative imports carry the `.ts` extension. Node runs the dev runner without a build step, and `rewriteRelativeImportExtensions` turns them into `.js` when Vercel compiles the function.
- Import `packages/api` by relative path (`../../packages/api/src/index.ts`), not by package name: on Vercel each `.ts` file becomes a `.js` file in place, so the package's `exports` entry would point at a file that is not there.
