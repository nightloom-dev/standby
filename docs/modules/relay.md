# relay

**Purpose.** `POST /api/send`: the only way a browser transaction reaches the chain (INV-3). The body is checked against a write allow-list, then OpenZeppelin Channels testnet builds the envelope, pays the fee and submits it. The Channels key never leaves the server.

**Entry.** `server/src/relay/index.ts`. The router in `server/src/index.ts` checks the `Origin` header as for every `POST` (server-api.md §2), reads the body as text and calls `relaySend`. The allow-list rules live in `allow.ts` (`isAllowed`, `isAuthAllowed`); only `index.ts` imports it.

**Exports.**

| Name | What it is |
| --- | --- |
| `checkSend(body, allow)` | Pure. Decides whether a parsed body may be forwarded. Returns the checked `params` or a failure with status, code and message. |
| `relaySend(bodyText, deps)` | Parses, runs `checkSend`, posts to Channels, maps the answer. `deps` = `{ allowList, apiKey, fetch }`. |
| `SEND_FUNCTIONS` | The `line` functions a browser may call: `create_line`, `join`, `set_home`, `unlock`, `spend`. |
| `CHANNELS_URL` | `https://channels.openzeppelin.com/testnet/` |
| types | `SendAllowList`, `SendParams`, `SendCheck`, `SendAnswer`, `SendResult`, `SendFailure`, `RelayDeps` |

**Allow-list.** `allow` is `{ line, accountWasmHash, webauthnVerifier }`: `line` and `smartAccount.accountWasmHash`, `smartAccount.webauthnVerifier` of `deployments/testnet.json`. A missing id is `null` and allows nothing of its kind (a deploy needs both smart-account ids), so before the first deploy every body gets 403.

- The body is exactly `{ func, auth }`. A body that is exactly `{ xdr }` (the kit's `sendXdr()`) is 403 `NOT_ALLOWED`: its envelope's auth entries would go unchecked, and the kit posts it only with a deployer of its own (`dist/kit/deploy-ops.js` line 205), which this app does not configure. Any other key is 400. Channels also takes `skipWait`, `fundRelayerId`, `getTransaction` and `management`; none of them passes.
- Every value must be base64 XDR in its canonical form: it is decoded with `@stellar/stellar-sdk` and encoded again, and the two strings must be equal. The SDK decoder skips spaces, so without this a string could mean one thing here and another to a stricter decoder.
- The host function must be one of:
  - `invokeContract` on `line` with a name in `SEND_FUNCTIONS`;
  - the kit's wallet deploy and nothing near it: `createContractV2` (not the old `createContract`) from an address preimage (not from an asset), executable the WASM hash `accountWasmHash`, constructor arguments exactly `[ Vec[ Vec[Symbol("External"), Address(webauthnVerifier), Bytes(key data)] ], Map{} ]`. The key data is the 65-byte uncompressed P-256 key (first byte 4) followed by a credential id of at least one byte. So one passkey signer, no policy, and no contract address other than the verifier.
- Every authorization entry must fit `func`. The relayer's channel account is the transaction source, so an entry with source-account credentials would make that account authorize whatever the entry names. All of these are 403 `NOT_ALLOWED`:
  - a call: each entry must have address credentials (`sorobanCredentialsAddress` or `sorobanCredentialsAddressV2`; source-account and with-delegates are refused) and a root invocation equal to `func` itself: same contract, function name and arguments. Sub-invocations under that root are allowed (`join` carries `usdc.approve`). No entries at all is allowed (`unlock`).
  - a deploy: exactly one entry, `sorobanCredentialsAddress` for the preimage's own address, root invocation the same `createContractV2` arguments as `func`, no sub-invocation.

**Answers.**

| Case | HTTP | Body |
| --- | --- | --- |
| Channels confirmed the transaction | 200 | `{ "success": true, "data": { "transactionId", "hash", "status" } }` |
| `Origin` is not `ALLOWED_ORIGIN` (checked before the body is read) | 403 | `FORBIDDEN_ORIGIN` |
| Not JSON, another shape, XDR that does not decode | 400 | `BAD_REQUEST` |
| Off the allow-list, an auth entry that does not fit, `{ xdr }`, or no deployment ids yet | 403 | `NOT_ALLOWED` |
| `CHANNELS_API_KEY` is not set (checked after the allow-list) | 500 | `INTERNAL` |
| Channels answered an error or something unreadable | 502 | `UPSTREAM`; `message` holds the Channels status, error text and code |
| No answer: 30 s passed, or the request failed | 502 | `UPSTREAM`; `message` is one of two fixed texts, `Channels did not answer within 30 s` or `The request to Channels failed` |

Errors are `{ "error": { "code", "message" } }` like every other route. When no answer came, the error's own text is never used: for a header value with a control character undici's message quotes the value, and that value is the key. The log gets the fixed text and `cause.name` only.

**Wire formats, as read from source.**

- Browser → server. `smart-account-kit` 0.11.1 `dist/relayer.js`: `send()` posts `JSON.stringify({ func, auth })` (line 212), `sendXdr()` posts `JSON.stringify({ xdr })` (line 239), with headers `Content-Type`, `X-Client-Name`, `X-Client-Version`. With the shared default deployer and a `relayerUrl` (this app's setup) the kit uses only `send()`: for the deploy (`dist/kit/deploy-ops.js` line 162) and for every signed call (`dist/kit/tx-ops.js` line 52).
- What the kit puts in `{ func, auth }` for a wallet deploy (`dist/kit/deploy-ops.js` `buildDeployTransaction`, lines 257–341): `func` is the `createContractV2` that `Operation.createCustomContract` builds (address preimage of the deployer with salt `sha256(credential id)`, executable `contractExecutableWasm(accountWasmHash)`), with constructor arguments from `{ signers: [External(webauthnVerifier, publicKey ‖ credentialId)], policies: new Map() }` (lines 261–273; the web passes no policies). `auth` is one entry: the simulated root invocation, refused by the kit itself unless it is the same `createContractV2` with no sub-invocations (lines 296–319), under fresh `sorobanCredentialsAddress` credentials of the deployer (line 324, `auth-payload.js` line 216), signed with the deployer key. The constructor encoding was checked by running the bindings' `Spec.funcArgsToScVals("__constructor", …)` from `smart-account-kit-bindings` 0.6.0: it gives exactly the shape above.
- What the kit puts in `{ func, auth }` for a signed call (`dist/kit/tx-ops.js` `signAndSubmit` and `signResimulateAndPrepare`, lines 346–365, then `sendAndPoll` line 52): `func` is the simulated `invokeContract`; `auth` is every entry of the simulation, each signed by the passkey (`dist/kit/webauthn-ops.js` `signAuthEntry`), which throws for an entry that is not the connected wallet's (line 61), for with-delegates credentials (line 56) and for source-account ones (`getAddressCredentials`). The credential version of the simulation, V1 or V2, is kept (`auth-payload.js` line 169). `rpc.assembleTransaction` keeps these signed entries (`@stellar/stellar-sdk` `rpc/transaction.js` line 87).
- Server → browser. Same file: success needs an HTTP 2xx and `success === true` (line 96); the kit then reads `transactionId`, `hash`, `status` from `data` (lines 83–90, 123–130). `hash` must be 64 hex characters (`tx-ops.js` line 57). On failure the kit keeps one string: a top-level `message`, else a top-level string `error`, else `Relayer request failed with status <HTTP status>` (lines 98–122). Our error body has neither string, so the kit reports the status; `web/src/wallet` reads it from there.
- Server → Channels. `@openzeppelin/relayer-plugin-channels` 0.21.1 `dist/client/channels-client.js`: `POST <baseUrl>/` (line 368) with `Authorization: Bearer <key>` (line 55) and the body `{ "params": <the browser's body> }` (line 337). The relay rebuilds `params` from the checked values; for a body the kit wrote the bytes are the same.
- Channels → server. Same package, `README.md` "Response" and `dist/client/types.d.ts`: `{ "success": true, "data": { "transactionId", "hash", "status" } }`, or `{ "success": false, "error": "<text>", "data": { "code", "details" } }` with a non-2xx status.

**Why plain `fetch`.** The request is one POST with one header. The Channels package would add `axios` and `@openzeppelin/relayer-sdk` to the Vercel function for that.

**Not verified until a live run with a key.**

- Whether the testnet RPC's simulation gives wallet entries `sorobanCredentialsAddress` or `sorobanCredentialsAddressV2`; both pass.
- That each `line` function in `SEND_FUNCTIONS` calls `require_auth()` on its own arguments, so the simulated root invocation is the call itself. The contract source is not in this repo; a `require_auth_for_args` with other arguments would be refused here.
- `auth: []` is accepted for `line` calls (`unlock` needs no signature). The live run must confirm that Channels does not fill `auth` from its own simulation with source-account entries, which its channel account would then authorize.
- That the managed testnet service takes the request exactly as the client source builds it, trailing slash included.
- How long a confirmed submission takes. Channels answers after the ledger closes and polls for up to 25 s; `skipWait` is no way out, because it returns no hash and the kit needs one. The relay waits 30 s, the Channels client's own default. server-api.md §1 expects every route under 10 s.
- The Channels error text and code for a contract failure, an expired auth entry and a spent fee budget.
