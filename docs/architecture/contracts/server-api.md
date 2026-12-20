# Interface: server HTTP API

Between: `web/` ⇄ `server/`. Types and zod schemas live in `packages/api`. Built by `unwinned`.
Sources: SPEC §2, §3.3, AC-01, AC-08, AC-10 to AC-13, INV-3, INV-9 and the ARCHITECTURE "Interfaces" table and "Flows". Neighbours: [line.md](line.md), [quake-registry.md](quake-registry.md), [config.md](config.md).

## 1. Conventions

- All routes are under `/api`. Bodies are JSON (`content-type: application/json`). Field names are camelCase.
- On-chain amounts (`i128`, stroops) are decimal strings: `"1085000000"`. Ids `lineId` and `spendId` are numbers.
- Decimal values from Gaian (`fiatAmount`, `exchangeRate`, `protocolFeeUsd`, `minimumFeeUsd`, `settlementAmount`) are decimal strings with the digits Gaian sent.
- Transaction hashes are 64 lower-case hex characters. Times are Unix milliseconds as numbers.
- `Share` here is the JSON form of the contract's `Share` (line.md §2): addresses and amounts as strings.
- Every route is designed to answer in under 10 s (Vercel Hobby), except `/api/send` (Channels answers after the ledger closes, so the relay waits up to 30 s) and `/api/watch/tick` (each attestation waits for its ledger; a tick sends at most 4).
- The server keeps no store. It derives state from the chain and from Gaian on each request.
- `packages/api` exports one zod schema per type of §4, named after the type in camelCase with the suffix `Schema` (`payQuoteRequestSchema`), and the type itself under the name used here.

## 2. Auth

| Check | Applies to | Rule | On failure |
|---|---|---|---|
| Origin | every `POST` route except `/api/watch/tick` | Header `Origin` equals `ALLOWED_ORIGIN` exactly | 403 `FORBIDDEN_ORIGIN`, before the body is read |
| Bearer | `POST /api/watch/tick` | Header `Authorization: Bearer <TICK_TOKEN>` | 401 `UNAUTHORIZED` |

`GET` routes are public. There are no cookies, no sessions and no CORS headers: the API is same-origin only.

## 3. Errors

Every failure of a route, except `/api/rpc` (§5), is `{ "error": { "code": string, "message": string } }` with the HTTP status below. `message` is English text for logs; the web picks its own text by `code`.

| HTTP | `code` | When |
|---|---|---|
| 400 | `BAD_REQUEST` | Body or query does not pass the zod schema. |
| 401 | `UNAUTHORIZED` | Tick without the right Bearer token. |
| 403 | `FORBIDDEN_ORIGIN` | Origin check failed. |
| 403 | `NOT_ALLOWED` | `/api/send` body is outside the allow-list (§6). |
| 404 | `NOT_FOUND` | Unknown route, quote or order. |
| 405 | `METHOD_NOT_ALLOWED` | A known route called with another HTTP method. |
| 409 | a `line` error name, unchanged: `NotFound`, `LineClosed`, `OverLimit`, `InsufficientLine`, `StaleRate`, `UnknownCurrency` | A simulation of `line.preview` returned that contract error (line.md §6). |
| 409 | `CONFLICT` | Gaian answered `CONFLICT`; or `/api/pay/send` found the order not open (§7 step 5.4), so nothing is signed. |
| 422 | `QR_INVALID`, `USER_NOT_ELIGIBLE` | Gaian answered with that code. |
| 409 | `SPEND_MISMATCH` | `/api/pay/send`: the spend does not match the order (§7 step 5). |
| 409 | `XDR_MISMATCH` | `/api/pay/send`: the payment XDR fails an INV-9 check (§7 step 5.2) or its `maxTime` has passed. Nothing is signed. |
| 502 | `UPSTREAM` | Gaian (any other code), Stellar RPC, Channels, USGS or EMSC failed or timed out. |
| 500 | `INTERNAL` | Anything else. On `/api/rate` and `/api/pay/*` also: the Gaian keys or `GAIAN_USER_ID` are unset; `deployments/testnet.json` names no `line`, `usdcSac` or `settlement`, or the chain bindings are not wired ("not deployed"); `SETTLEMENT_SECRET` is unset or is not the key of `settlement`. |

Contract error names keep their PascalCase (`NotFound`); the server's own codes are upper case (`NOT_FOUND`).

## 4. Routes and types

| Method | Path | Auth | Request | 200 response | Error codes |
|---|---|---|---|---|---|
| GET | `/api/health` | — | — | `Health` | `UPSTREAM` |
| POST | `/api/rpc` | Origin | one JSON-RPC 2.0 request | JSON-RPC 2.0 response | §5 |
| POST | `/api/send` | Origin | `SendRequest` | relayer result (§6) | `NOT_ALLOWED`, `UPSTREAM` |
| GET | `/api/feed?days=7` | — | `days`: integer 1–7, default 7 | `FeedResponse` | `BAD_REQUEST`, `UPSTREAM` |
| POST | `/api/watch/tick` | Bearer | empty | `TickResponse` | `UNAUTHORIZED`, `UPSTREAM` |
| GET | `/api/rate?country=PH` | — | `country`: two-letter code of a Gaian market | `RateResponse` | `BAD_REQUEST`, `UPSTREAM` |
| POST | `/api/pay/quote` | Origin | `PayQuoteRequest` | `PayQuoteResponse` | `QR_INVALID`, `USER_NOT_ELIGIBLE`, the six `line` names, `UPSTREAM` |
| POST | `/api/pay/order` | Origin | `PayOrderRequest` | `PayOrderResponse` | `NOT_FOUND`, `CONFLICT`, `USER_NOT_ELIGIBLE`, `UPSTREAM` |
| POST | `/api/pay/send` | Origin | `PaySendRequest` | `PaySendResponse` | `NOT_FOUND`, `SPEND_MISMATCH`, `XDR_MISMATCH`, `CONFLICT`, `UPSTREAM` |
| GET | `/api/pay/:orderId?xdr=…` | — | `xdr`, optional: the order's `paymentXdr`, URL-encoded | `PayStatusResponse` | `BAD_REQUEST`, `NOT_FOUND`, `UPSTREAM` |
| POST | `/api/demo/family` | Origin | `DemoFamilyRequest` | `DemoFamilyResponse` | `BAD_REQUEST`, `UPSTREAM` |

`BAD_REQUEST`, `FORBIDDEN_ORIGIN` and `INTERNAL` can come from any route. `/api/demo/family` seeds a 7-day replay line with three demo payers (`DEMO_PAYER_SECRETS`) for a judge's passkey wallet (ADR-0007); without the deployment or three valid seeds it answers `500 INTERNAL`.

```ts
type ApiError = { error: { code: string; message: string } };

// `line`, `quakeRegistry` and `settlementUsdc` are null until the first deploy writes deployments/testnet.json.
type Health = {
  network: "testnet"; latestLedger: number;
  line: string | null; quakeRegistry: string | null; settlementUsdc: string | null;
};

type SendRequest = { func: string; auth: string[] } | { xdr: string }; // { xdr } parses, then gets 403 NOT_ALLOWED (§6)

type FeedReading = {
  sourceId: string; author: string; timeMs: number;
  lat: number; lon: number; depthKm: number; mag: number; place: string; url: string;
};
type FeedQuake = {
  quakeId: string;
  feeds: { usgs: FeedReading; emsc?: FeedReading };
  onchain: { confirmed: boolean; txHash: string | null };
};
type FeedResponse = { quakes: FeedQuake[] };

type TickResponse = {
  attested: { quakeId: string; feed: "usgs" | "emsc"; txHash: string }[];
  confirmed: string[];
  failed: { quakeId: string; feed: "usgs" | "emsc"; message: string }[];
};

type RateResponse = { country: string; fiatCurrency: string; exchangeRate: string };

type Share = { payer: string; amount: string; fair: string };

type PayQuoteRequest = { lineId: number; qrString: string; fiatAmount: string };
type PayQuoteResponse = {
  quoteId: string; expiresAtMs: number;
  country: string; fiatCurrency: string; fiatAmount: string; beneficiaryName: string | null;
  exchangeRate: string; protocolFeeUsd: string; minimumFeeUsd: string;
  settlementAmount: string; amountStroops: string;
  shares: Share[];
};

type PayOrderRequest = { quoteId: string; simulate?: "fail" };
type PayOrderResponse = { orderId: string; settlementAmount: string; amountStroops: string; paymentXdr: string };

type PaySendRequest = { orderId: string; spendTxHash: string; paymentXdr: string };
type PaySendResponse = { paymentTxHash: string; verify: { status: number } };

type PayStatusResponse = {
  status: number; statusLabel: string;
  outcome: "pending" | "paid" | "refunded" | "review";
  spendId: number | null; paymentTxHash: string | null; settleTxHash: string | null;
};

type DemoFamilyRequest = { recipient: string }; // C… passkey smart-account address
type DemoFamilyResponse = { lineId: number; reused: boolean };
```

Field notes:

- **`Health`**: `latestLedger` from Stellar RPC `getLatestLedger`; `line` and `quakeRegistry` are the contract ids of config.md; `settlementUsdc` is `usdc.balance(settlement)` in stroops (AC-13).
- **`FeedReading`** holds the raw feed values, not the fixed-point ones, so the screen equals the feed JSON (AC-01). `place` is USGS `properties.place` or EMSC `properties.flynn_region`. `url` is the feed's event page. `author` and `sourceId` follow quake-registry.md §3.
- **`FeedQuake`**: one entry per USGS M4.5+ event of the last `days` days; `quakeId` is the USGS id. `emsc` is present only when an EMSC event agrees with it within the tolerances of quake-registry.md §5 (the closest in time if several). `confirmed` is true when the registry's `get(quakeId)` returns a quake. `txHash` is the transaction that emitted `confirmed`; `null` if not confirmed or if the RPC no longer serves that event.
- **`TickResponse`** lists what this tick attested, which quake ids it confirmed, and the attestations that failed (the tick goes on to the next quake). A tick is safe to repeat: known readings are skipped and the contract ignores duplicates. It sends at most 4 attestations, oldest first. With no `quake-registry` deployed the tick answers 502 `UPSTREAM`.
- **Feeds.** USGS down → `/api/feed` answers 502 `UPSTREAM`. EMSC down → the USGS events are listed without `emsc`. EMSC is asked from magnitude 4.0, because it often rates an event a few tenths below USGS; the list itself stays USGS M4.5+. Both feed answers are cached for 60 s; on-chain state is never cached.
- **`RateResponse`**: `exchangeRate` is Gaian's `/api/v2/exchange-rate` value for the country, fiat units per 1 USDC.
- **`PayQuoteResponse`**: `quoteId`, `exchangeRate`, `protocolFeeUsd`, `minimumFeeUsd` and `settlementAmount` are Gaian's quote fields. `expiresAtMs` is the end of the quote's 120 s life. `beneficiaryName` is from Gaian `parseQr`. `amountStroops = settlementAmount × 10^7`, exact. `shares` is the result of simulating `line.preview(lineId, amountStroops)`.
- **`PayOrderRequest.simulate`**: `"fail"` makes the server send Gaian's sandbox header `x-sandbox-outcome: fail` for this order (AC-10).
- **`PayOrderResponse.paymentXdr`** is `${xdr}.${mac}`: Gaian's `encodedTransaction` (base64 XDR, as `placeOrder` sent it; Gaian's `GET` order does not repeat it) and the server's HMAC, opaque to the web. `mac` = base64url(HMAC-SHA256(key, `orderId` + "." + `xdr`)), key = SHA-256("standby/payment-xdr/v1" + `SETTLEMENT_SECRET`): a caller cannot bring an XDR of its own choosing. The web sends it back with `/api/pay/send` and the status poll, and the server checks it again each time (§7). `amountStroops` is the XDR's amount, what the spend must draw.
- **`PaySendResponse.verify.status`** is Gaian's `verify` status; `1` means accepted (AC-08).
- **`PayStatusResponse`**: `status` and `statusLabel` are Gaian's order status (`10`, `completed`). `outcome` mirrors the spend on-chain: `Pending` → `pending`, `Paid` → `paid`, `Refunded` → `refunded`; it is `pending` and `spendId` is `null` while no spend exists for the order. `review`: the spend is `Pending`, Gaian closed the order as cancelled or expired, and our payment is in a ledger, or the poll carries no `xdr` that passes the checks; the server does not refund it and the web shows "needs review". A `refunded` outcome with `paymentTxHash` set is a refund Standby advanced: Gaian failed the payout (`20`, `failed`) after our payment landed and kept the USDC (DAY1.md, check 1c), so `line.settle(spend_id, false)` paid each share back from the settlement account. `paymentTxHash` is the settlement account's payment to Gaian. `settleTxHash` is the `line.settle` transaction.
- **`DemoFamilyResponse`**: `lineId` of a 7-day replay line for `recipient` (limit 15 USDC) joined by the three demo payers (EUR / CAD / GBP, weights 50/30/20%). `reused` is `true` when `recipient` already has a line with payers, so repeats do not create extra lines.

## 5. `/api/rpc`: method allow-list

- The body is one JSON-RPC 2.0 request object. An array (batch) or a body that is not a JSON-RPC request is answered with HTTP 400 and JSON-RPC error `-32600`; a body that is not JSON at all, with HTTP 400 and `-32700`.
- Allowed methods, read and simulate only: `getHealth`, `getNetwork`, `getLatestLedger`, `getVersionInfo`, `getFeeStats`, `getLedgerEntries`, `getLedgers`, `getEvents`, `getTransaction`, `getTransactions`, `simulateTransaction`.
- Any other method, `sendTransaction` included, is not forwarded. The answer is HTTP 403 with `{ "jsonrpc": "2.0", "id": <id>, "error": { "code": -32601, "message": "Method not allowed: <method>" } }`: a refused write shows as a failed request in the network log.
- An allowed request is forwarded to `STELLAR_RPC_URL` and the upstream JSON-RPC answer comes back with HTTP 200. An upstream failure (not 2xx, timeout, not JSON) is HTTP 502 with JSON-RPC error `-32603`.
- The browser's Stellar SDK and wallet kit use `/api/rpc` as their RPC URL. The browser never talks to another RPC (AC-12, INV-3).

## 6. `/api/send`: write allow-list

The only way a browser transaction reaches the chain. The body is the body the `smart-account-kit` relayer client's `send()` posts, which is also a body of OpenZeppelin Channels: `{ func, auth }` (base64 XDR of a `HostFunction` and of its `SorobanAuthorizationEntry` list). Each value must be base64 XDR in its canonical form. The full rules and the kit source they were read from: `docs/modules/relay.md`.

1. A body that is exactly `{ xdr }` (the kit's `sendXdr()`, a signed `TransactionEnvelope`) is 403 `NOT_ALLOWED`: its auth entries would go unchecked, and the kit posts it only with a deployer of its own, which this app does not configure. Any other shape is 400 `BAD_REQUEST`.
2. Forward only if `func` is one of these:
   - `invokeContract` on the `line` contract id of config.md, and the function name is one of `create_line`, `join`, `set_home`, `unlock`, `spend`;
   - a smart-account deploy exactly as the kit builds it: `createContractV2` (never the old `createContract`) from an address preimage (never from an asset), executable the WASM hash `smartAccount.accountWasmHash` of config.md, constructor arguments exactly `[ Vec[ Vec[Symbol("External"), Address(smartAccount.webauthnVerifier), Bytes(key data)] ], Map{} ]`, where the key data is a 65-byte uncompressed P-256 key (first byte 4) followed by a credential id of at least one byte. One passkey signer, no policy, no other contract address.
3. Every entry of `auth` must fit `func`. The relayer's channel account is the transaction source, so source-account credentials would make it authorize whatever the entry names.
   - For a call: address credentials only (`sorobanCredentialsAddress` or `sorobanCredentialsAddressV2`; source-account and with-delegates are refused), and the root invocation equal to `func`: same contract, function name and arguments. Sub-invocations under that root are allowed. An empty `auth` is allowed.
   - For a deploy: exactly one entry, `sorobanCredentialsAddress` of the preimage's own address, root invocation the same `createContractV2` arguments, no sub-invocation.
4. Anything else: 403 `NOT_ALLOWED`. Nothing is forwarded. While config.md has no ids, every body is 403.
5. Forward to Channels testnet: `POST https://channels.openzeppelin.com/testnet/` with `Authorization: Bearer <CHANNELS_API_KEY>` and the body `{ "params": { func, auth } }`, rebuilt from the checked values. On success return HTTP 200 with what Channels answered, `{ success: true, data: { transactionId, hash, status } }`: this is the shape the kit's relayer client reads. A Channels error answer is 502 `UPSTREAM` with the Channels status, error text and code. No answer is 502 `UPSTREAM` with one of two fixed texts, never the error's own: `Channels did not answer within 30 s` or `The request to Channels failed`. A missing `CHANNELS_API_KEY` is 500 `INTERNAL`, checked after the allow-list.

`settle` and `attest` are never accepted here. The server signs them itself.

## 7. Pay flow

`amountStroops` is the `amount` of `line.spend`. `orderId` is its `order_ref`.

| # | Who calls | What | Result |
|---|---|---|---|
| 1 | web → server | `POST /api/pay/quote { lineId, qrString, fiatAmount }` | Server → Gaian `parseQr`, then `quote` with `fromAddress` = settlement. Server simulates `line.preview(lineId, amountStroops)`. A contract error stops the flow here, before any order (AC-09, AC-11). |
| 2 | web | Shows fiat amount, fees and shares. Mom confirms. | — |
| 3 | web → server | `POST /api/pay/order { quoteId }` | Server → Gaian `orders`, checks the XDR (step 5.2). Returns `orderId`, `amountStroops` and `paymentXdr`. |
| 4 | web → wallet → server | Passkey signs `line.spend(lineId, amountStroops, orderId)`; the kit submits through `POST /api/send`. | One transaction with a transfer per payer into settlement. The web keeps its hash as `spendTxHash`. |
| 5 | web → server | `POST /api/pay/send { orderId, spendTxHash, paymentXdr }` | Server checks the XDR and the spend, signs the XDR, submits it, calls Gaian `verify`. Returns `paymentTxHash` and `verify`. |
| 6 | web → server | `GET /api/pay/:orderId?xdr=<paymentXdr>`, every 2 s until `outcome` is not `pending` | Server reads the Gaian order. On a terminal status it calls `line.settle`. |
| 7 | web | Shows the receipt: `spendTxHash`, `paymentTxHash`, `settleTxHash`, each linked to stellar.expert. | — |

Step 5, in this order. The server signs only after every check passes (INV-9).

1. Fetch the Gaian order `orderId`. Unknown → `NOT_FOUND`. Gaian's `GET` order has no `encodedTransaction`, `memo` or `tokenAddress`, and rounds `settlementAmount` to 6 decimals (gaian.md, point 7): the XDR is the body's `paymentXdr`.
2. XDR checks on `paymentXdr`, any failure → `XDR_MISMATCH`: the MAC is this order's (split on the last ".", constant-time compare); the order has `depositAddress` and `settlementAmount`; canonical base64; a plain v1 envelope (no fee bump), not yet signed; source = settlement account, not muxed; fee ≤ 0.1 XLM; plain time bounds only (no ledger bounds, sequence conditions or extra signers), `minTime` ≤ now + 60 s, `maxTime` set and ≤ now + 1 h; no Soroban data; memo = a non-empty `MEMO_TEXT`; exactly one operation, a `payment`, with no other source; destination = order `depositAddress`; asset = the deployment's `usdcSac`; amount = order `settlementAmount` in stroops, where a `settlementAmount` of at most 6 decimals matches an amount less than 10 stroops away. The XDR's amount is the payment's amount from here on. The hash is the testnet hash. If `getTransaction(hash)` is `SUCCESS`, an earlier request paid: go to 5, signing nothing.
3. Spend checks, any failure → `SPEND_MISMATCH`:
   - `getTransaction(spendTxHash)` is `SUCCESS`;
   - it holds exactly one `spent` event from the `line` contract with `order_ref = orderId`;
   - the sum of `shares[].amount` equals the payment's amount;
   - its USDC `transfer` events into the settlement account add up to the same amount;
   - the line's `Order(order_ref)` entry (line.md §8) holds this `spend_id` (the one step 6 settles);
   - `line.spend_of(spend_id).status` is `Pending`.
4. The payment `FAILED` on-chain → `UPSTREAM`. The order must be open, code `0` or `1` with label `pending` or `awaiting_deposit` (an allow-list), else `CONFLICT`. `maxTime` passed → `XDR_MISMATCH`. Then sign the XDR unchanged with `SETTLEMENT_SECRET` and submit it to `STELLAR_RPC_URL` directly (not through `/api/rpc`).
5. Call Gaian `verify` with the payment hash.

A repeat of step 5 is safe: only the XDR `/api/pay/order` sealed for this order passes step 5.2, so its hash is fixed and it can land only once; a repeat after settle answers the landed hash (step 5.2).

Step 6. Gaian's state counts only when code and label agree: completed (`10`, `completed`), closed (`20`, `21`, `22` with `failed`, `cancelled`, `expired`). Our payment is the poll's `xdr` when it passes the checks of step 5.2; it *cannot land* when `getTransaction` does not find it and now > its `maxTime` + 60 s. Without an `xdr` that passes (the line screen polls without one), the server cannot tell whether a payment landed or can still land: it settles nothing, and a spend already settled is reported from the chain.

1. Find the spend: `spend_id` from the line's `Order(order_ref)` entry (line.md §8), then `line.spend_of`.
2. Spend `Pending`, order completed, our payment in a ledger → `line.settle(spend_id, true)`. Completed without our payment in a ledger → nothing, logged.
3. Spend `Pending`, order closed, our payment cannot land → `line.settle(spend_id, false)`: each payer gets their share back in one transaction (AC-10). Closed while our payment can still land → nothing yet.
4. Spend `Pending`, order `failed` (`20`, `failed`), our payment in a ledger → `line.settle(spend_id, false)` from the settlement account's float: Gaian keeps the USDC after a failed payout (DAY1.md, check 1c), so Standby advances the refund.
4a. Spend `Pending`, order cancelled or expired with our payment in a ledger, or closed with no `xdr` that passes the checks → nothing: `outcome` is `review`, a person decides.
5. Any other state → nothing; `outcome` stays `pending`.
6. `AlreadySettled` from a parallel poll counts as success; the server reads the status again.

Chain calls that have no route: the web reads and simulates through `/api/rpc` (`line`, `spend_of`, `ledger`, `zone_inputs`, `preview`, registry `get` and `readings`, Reflector `lastprice`, `usdc.allowance`, `usdc.balance`, `getEvents`). The server signs `attest` with the watcher keys and `settle` with the settlement key.

## Decisions made here

1. `Health` is flat, with the fields of §4.
2. Stroops and Gaian decimals travel as strings; ids as numbers; times as milliseconds.
3. The Origin check covers every `POST` route except the tick, not only `/api/send`.
4. The server's own error codes and the HTTP statuses of §3. Gaian codes other than the three named ones become `UPSTREAM`.
5. RPC allow-list of eleven read and simulate methods; a blocked method gets JSON-RPC error `-32601` with HTTP 403; batches are refused with HTTP 400.
6. `/api/send` refuses `{ xdr }` with 403 `NOT_ALLOWED`: the kit never posts it, and its auth entries would go unchecked.
7. `/api/feed`: `days` 1–7; raw feed values; `emsc` only when it agrees within the registry tolerances; `txHash` may be `null`.
8. `TickResponse` and `RateResponse` shapes.
9. `PayQuoteResponse` adds `quoteId`, `expiresAtMs`, `amountStroops`, `beneficiaryName`, `country`, `fiatCurrency`, `fiatAmount` to the Gaian fee and rate fields.
10. `order_ref` is the Gaian order id. `PayOrderResponse` returns `amountStroops` so the web does no decimal math, and `paymentXdr`, which the web carries back because Gaian's `GET` order does not repeat it (open question 4).
11. `PayStatusResponse` adds `spendId` and `paymentTxHash` to the ARCHITECTURE fields.
12. The server is stateless. It finds a spend by reading the `Order(order_ref)` entry of the `line` contract (ADR-0006).
13. Terminal Gaian states: completed → paid once our payment landed; failed, cancelled, expired → refund once our payment cannot land; failed after our payment landed → refund advanced from the settlement account (DAY1.md, check 1c); cancelled or expired after it landed, or no `xdr` that passes → `review`. Only the number `10` is verified, so code and label must agree (step 6).
14. The web polls every 2 s.
15. `/api/demo/family` seeds a 7-day replay line (limit 15 USDC) with three demo payers for a judge's passkey wallet, idempotent per recipient (ADR-0007).
16. zod schema names: type name in camelCase plus `Schema`.

## Open questions

1. SPEC INV-3 says `/api/send` forwards calls to "our two contracts". ARCHITECTURE lists only five `line` functions. No browser flow calls the registry. This file follows ARCHITECTURE.
2. SPEC AC-11 says the web simulates `preview` before it asks Gaian for an order. ARCHITECTURE "Flows" puts the simulation inside `/api/pay/quote`, on the server. This file follows ARCHITECTURE; the result still arrives before the order.
3. SPEC §3.2 lists USGS and EMSC events on `/`. ARCHITECTURE's `feeds{usgs, emsc?}` has no place for an EMSC-only event. This file follows ARCHITECTURE: EMSC-only events are not listed.
4. Answered: SPEC §3.2 wants the Gaian payment hash for every spend on `/line/:id`; `paymentTxHash` was added. Gaian's `GET /api/v2/orders/{id}` does not return `encodedTransaction` (verified on testnet), so `/api/pay/order` returns it as `paymentXdr` and `/api/pay/send` and the status poll take it back, checked against the order each time. The line screen polls without an XDR, so its receipts carry no `paymentTxHash`: a gap against SPEC §3.2 that only stored XDRs would close. SPEC INV-9 still names the order's `memo` and `tokenAddress`, which `GET` no longer sends: the server requires a memo and pins the asset to the deployment's `usdcSac`. A look-alike XDR passes these checks too (payout.md, limits).
5. Gaian's XDR fixes the settlement account's sequence number. Any other transaction sourced from that account between `orders` and `/api/pay/send` (a `settle` for an earlier spend, a second order) makes the XDR invalid. Proposal: `settle` transactions use a watcher account as source and the settlement key signs only the authorization entry. Neither SPEC nor ARCHITECTURE covers this.
6. Closed (read in the sources of `smart-account-kit` 0.11.1 and the Channels client 0.21.1; a live run with a key is still due, Day-1 check 6): the kit posts only `{ func, auth }` to `relayerUrl`, never calls RPC `sendTransaction` itself when a relayer is set, and expects HTTP 2xx with `{ success: true, data: { transactionId, hash, status } }` where `hash` is 64 hex characters. §6 step 4 has the exact text.
7. Which Gaian call takes `x-sandbox-outcome` is not verified. If it is `verify`, `simulate` must move from `/api/pay/order` to `/api/pay/send`.
8. `line.settle` runs only when someone calls `GET /api/pay/:orderId`. If mom closes the page, the spend stays `Pending` and the USDC stays in the settlement account. Should the tick also sweep pending spends?
9. Closed (ADR-0007): `/api/demo/family` and `DEMO_PAYER_SECRETS` are active for judge self-testing on testnet.
