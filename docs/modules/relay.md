# relay

**Purpose.** `POST /api/send`: the only way a browser transaction reaches the chain (INV-3). The body is checked against a write allow-list, then OpenZeppelin Channels testnet builds the envelope, pays the fee and submits it. The Channels key never leaves the server.

**Entry.** `server/src/relay/index.ts`. The router in `server/src/index.ts` checks the `Origin` header as for every `POST` (server-api.md §2), reads the body as text and calls `relaySend`.

**Exports.**

| Name | What it is |
| --- | --- |
| `checkSend(body, allow)` | Pure. Decides whether a parsed body may be forwarded. Returns the checked `params` or a failure with status, code and message. |
| `relaySend(bodyText, deps)` | Parses, runs `checkSend`, posts to Channels, maps the answer. `deps` = `{ allowList, apiKey, fetch }`. |
| `SEND_FUNCTIONS` | The `line` functions a browser may call: `create_line`, `join`, `set_home`, `unlock`, `spend`. |
| `CHANNELS_URL` | `https://channels.openzeppelin.com/testnet/` |
| types | `SendAllowList`, `SendParams`, `SendCheck`, `SendAnswer`, `SendResult`, `SendFailure`, `RelayDeps` |

**Allow-list.** `allow` is `{ line, accountWasmHash }` from `deployments/testnet.json`. A missing id is `null` and allows nothing of its kind, so before the first deploy every body gets 403.

- The body is exactly `{ func, auth }` or exactly `{ xdr }`. Any other key is 400. Channels also takes `skipWait`, `fundRelayerId`, `getTransaction` and `management`; none of them passes.
- Every value must be base64 XDR in its canonical form: it is decoded with `@stellar/stellar-sdk` and encoded again, and the two strings must be equal. The SDK decoder skips spaces, so without this a string could mean one thing here and another to a stricter decoder.
- `{ xdr }` must be a plain transaction envelope (no fee bump, no v0) with exactly one operation, of type `invokeHostFunction`.
- The host function must be `invokeContract` on `line` with a name in `SEND_FUNCTIONS`, or `createContract` / `createContractV2` whose executable is the WASM hash `accountWasmHash`.

**Answers.**

| Case | HTTP | Body |
| --- | --- | --- |
| Channels confirmed the transaction | 200 | `{ "success": true, "data": { "transactionId", "hash", "status" } }` |
| `Origin` is not `ALLOWED_ORIGIN` (checked before the body is read) | 403 | `FORBIDDEN_ORIGIN` |
| Not JSON, another shape, XDR that does not decode | 400 | `BAD_REQUEST` |
| Off the allow-list, or no deployment ids yet | 403 | `NOT_ALLOWED` |
| `CHANNELS_API_KEY` is not set (checked after the allow-list) | 500 | `INTERNAL` |
| Channels answered an error, something unreadable, or nothing in 30 s | 502 | `UPSTREAM`; `message` holds the Channels status, error text and code |

Errors are `{ "error": { "code", "message" } }` like every other route.

**Wire formats, as read from source.**

- Browser → server. `smart-account-kit` 0.11.1 `dist/relayer.js`: `send()` posts `JSON.stringify({ func, auth })` (line 212), `sendXdr()` posts `JSON.stringify({ xdr })` (line 239), with headers `Content-Type`, `X-Client-Name`, `X-Client-Version`. With the shared default deployer and a `relayerUrl` the kit uses only `send()`: for the deploy (`dist/kit/deploy-ops.js` line 162) and for every signed call (`dist/kit/tx-ops.js` line 52).
- Server → browser. Same file: success needs an HTTP 2xx and `success === true` (line 96); the kit then reads `transactionId`, `hash`, `status` from `data` (lines 83–90, 123–130). `hash` must be 64 hex characters (`tx-ops.js` line 57). On failure the kit keeps one string: a top-level `message`, else a top-level string `error`, else `Relayer request failed with status <HTTP status>` (lines 98–122). Our error body has neither string, so the kit reports the status; `web/src/wallet` reads it from there.
- Server → Channels. `@openzeppelin/relayer-plugin-channels` 0.21.1 `dist/client/channels-client.js`: `POST <baseUrl>/` (line 368) with `Authorization: Bearer <key>` (line 55) and the body `{ "params": <the browser's body> }` (line 337). The relay rebuilds `params` from the checked values; for a body the kit wrote the bytes are the same.
- Channels → server. Same package, `README.md` "Response" and `dist/client/types.d.ts`: `{ "success": true, "data": { "transactionId", "hash", "status" } }`, or `{ "success": false, "error": "<text>", "data": { "code", "details" } }` with a non-2xx status.

**Why plain `fetch`.** The request is one POST with one header. The Channels package would add `axios` and `@openzeppelin/relayer-sdk` to the Vercel function for that.

**Not verified until a live run with a key.**

- That the managed testnet service takes the request exactly as the client source builds it, trailing slash included.
- How long a confirmed submission takes. Channels answers after the ledger closes and polls for up to 25 s; `skipWait` is no way out, because it returns no hash and the kit needs one. The relay waits 30 s, the Channels client's own default. server-api.md §1 expects every route under 10 s.
- The Channels error text and code for a contract failure, an expired auth entry and a spent fee budget.
