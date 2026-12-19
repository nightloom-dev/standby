# wallet

**Purpose.** The passkey wallet of the web app: one smart account per passkey, no seed and no XLM. A thin wrapper over `SmartAccountKit` 0.11.1. Reads go to `/api/rpc`, every write goes to `/api/send` (INV-3); the browser calls no other host.

**Entry.** `web/src/wallet/index.ts`. `errors.ts` beside it holds the error mapping and is the unit-tested part.

**Exports.**

| Name | What it does |
| --- | --- |
| `createWallet(userName)` | Asks for a new passkey, then deploys its smart account through `/api/send`. Resolves `{ contractId, credentialId }` once the deploy is confirmed. |
| `connectWallet({ prompt? })` | Restores the saved session with no passkey prompt. With `prompt: true` and no session it asks for a passkey. Throws `NO_WALLET` when there is nothing to connect. |
| `signAndSubmit(transaction)` | Takes a simulated contract call (an `AssembledTransaction` from the bindings), signs its auth entries with the passkey and submits it through `/api/send`. Resolves `{ hash }` once the transaction is confirmed. |
| `WalletError`, `WalletErrorCode` | Every function rejects with a `WalletError`. The UI picks its text by `code`. |

| `code` | When |
| --- | --- |
| `CANCELLED` | The user closed the passkey prompt, or it timed out (`NotAllowedError`). |
| `NO_WALLET` | No session, the passkey's wallet is not known in this browser, or its account is not on-chain. |
| `RELAY_REFUSED` | `/api/send` answered 403: `NOT_ALLOWED` or `FORBIDDEN_ORIGIN`. |
| `UPSTREAM` | `/api/send` answered 502 or later, or the kit's relayer request timed out. |
| `FAILED` | Anything else; `message` says what. A 500 from `/api/send` lands here. |

**Configuration.** Nothing is hard-coded and there is no `VITE_*` variable. `smartAccount.accountWasmHash` and `smartAccount.webauthnVerifier` come from `deployments/testnet.json`, bundled at build time (config.md §1) through `import.meta.glob`, so the web builds before that file exists; until then every call rejects with `FAILED`. The network passphrase is the SDK's testnet constant.

**How the kit is set up, and why.**

- `rpcUrl` is `new URL("/api/rpc", location.origin).href`. The SDK's RPC client parses it with `new URL` (`@stellar/stellar-sdk` 17.5.0 `lib/esm/rpc/server.js` line 194), so a relative URL throws. The kit creates its RPC clients without options (`smart-account-kit` `dist/kit.js` line 274), and the SDK refuses plain http unless `Config.setAllowHttp(true)` is set (`lib/esm/utils/url.js` line 58). The wallet sets it only when the page itself is http, which is the local dev origin.
- `relayerUrl` is `"/api/send"`; a relative URL is fine here, the kit passes it to `fetch`.
- `signatureExpirationLedgers` is `SIGNATURE_LEDGERS` of `web/src/ports.ts` (120, about 10 min; the kit's default is an hour). A call whose answer got lost can land only until then, so mom's payment knows when a spend it did not see can no longer land and a new order is safe.
- `storage` is the kit's `IndexedDBStorage`: credentials and the session survive a reload.
- `indexerUrl: false` and `horizonUrl: false`. By default the kit calls a public indexer to find a wallet from a passkey alone, and public Horizon when the RPC no longer serves a wallet's creation transaction. Both are other hosts. Without them a wallet connects only in the browser that created it, and only while the RPC serves its creation transaction: `ledgerRetentionWindow` was 120960 ledgers (7 days) on the public testnet RPC on 19.12.2026. Remove the two lines to lift both limits.
- `web/vite.config.ts` pre-bundles the kit and the SDK. Found on first use instead, they make the dev server reload the page in the middle of the passkey call.

**RPC methods the kit uses** (all on the `/api/rpc` allow-list): `simulateTransaction`, `getLedgerEntries`, `getLatestLedger`, `getTransaction`. It calls `sendTransaction` only when no relayer is configured or a caller passes `forceMethod: "rpc"` (`dist/kit/tx-ops.js` lines 21–29 and 65); the wallet does neither.

**Errors, as read from source.** The kit keeps only the message of a relayer failure (`dist/kit/tx-ops.js` line 54, `dist/kit/deploy-ops.js` line 164). For our error body its relayer client writes `Relayer request failed with status <HTTP status>` (`dist/relayer.js` lines 98–122), and `errors.ts` reads the status out of that text. `errors.test.ts` runs the kit's own `RelayerClient` against our error bodies, so a kit upgrade that changes the text fails the test.

**e2e.** `e2e/wallet.spec.ts` creates a wallet in Chromium with a CDP virtual WebAuthn authenticator. It needs the testnet RPC and a Channels key in the server environment, so it runs only with `LIVE=1 npx playwright test` and is not part of `scripts/verify`. `playwright.config.ts` starts both dev servers itself and never downloads a browser: `PW_CHROMIUM` names the binary, else the newest Chromium build in the Playwright browser cache is used.

**Known limits.**

- A failed deploy leaves the new passkey without an account. Calling `createWallet` again makes another passkey; retrying the deploy of the first one is not wrapped.
- Not verified until a live run with a Channels key: a confirmed deploy, `connectWallet` after it, and `signAndSubmit` of a `line` call. Without a key the spec stops at its last step: the passkey exists, the deploy reaches `/api/send` and passes the allow-list, and the server answers 500 `INTERNAL`.
