# gaian

**Purpose.** A typed client for the Gaian v2 payments API, sandbox only (INV-1). It signs each request, sends it and turns the answer into typed data or a `GaianError`. It has no routes and keeps no state. Its caller is `server/src/payout`.

**Entry.** `server/src/gaian/index.ts`.

```ts
const gaian = createGaian({ apiKey, apiSecret, fetch?, now?, requestId? });
```

| Option | Meaning |
| --- | --- |
| `apiKey`, `apiSecret` | The caller passes `GAIAN_API_KEY` and `GAIAN_API_SECRET`. This module reads no env variable. `GAIAN_USER_ID` is the `userId` argument of the methods. |
| `fetch` | Defaults to the global `fetch`. Tests inject a fake. |
| `now` | Epoch milliseconds, defaults to `Date.now`. |
| `requestId` | Value of `X-Request-ID`, called once per request. Defaults to a random UUID. |

The base URL is the constant `GAIAN_BASE_URL` = `https://sandbox.gaian.network`. No option changes it.

Also exported: `GaianError`, `ORDER_STATUS`, `isTerminal`, and the types `Gaian`, `GaianOptions`, `User`, `KycSubmission`, `KycResult`, `Markets`, `ParseQrInput`, `ParsedQr`, `QuoteInput`, `Quote`, `PlaceOrderInput`, `SandboxOutcome`, `Order`, `OrderStatus`, `Verification`, `Rate`, `Limits`, `QrNetwork`.

## Methods

| Method | Gaian call | Resolves with |
| --- | --- | --- |
| `createUser()` | `POST /api/v2/users`, no body | `{ userId }` |
| `submitKyc(userId, kyc)` | `POST /api/v2/users/{id}/kyc` | `{ kycStatus }`. `PROCESSING` is not the outcome: poll `markets`. |
| `markets(userId)` | `GET /api/v2/users/{id}/markets` | `{ PH: { status }, … }`; status is `APPROVED`, `PENDING`, `NOT_STARTED` or `REJECTED` |
| `parseQr({ qrString, country?, network? })` | `POST /api/v2/parseQr` | `{ isValid, country, qrProvider, bankBin, accountNumber, amount, currency, beneficiaryName, bankName }`; all but `isValid` may be absent |
| `quote({ qrString, amount, country?, userId, fromAddress, network? })` | `POST /api/v2/quote`, always with `chainId: 148` and `settlementCurrency: "USDC"` | `{ quoteId, fiatAmount, fiatCurrency, settlementAmount, exchangeRate, protocolFeeUsd, minimumFeeUsd, tenantFeeUsd?, settlementBaseUsd?, expiresAt }` |
| `placeOrder({ quoteId, sandboxOutcome? })` | `POST /api/v2/orders`; `sandboxOutcome` becomes the header `x-sandbox-outcome` (`fail`, `pending`, `stuck`, `timeout`, `paidbutfailed`) | `Order` |
| `verifyOrder(orderId, transactionHash)` | `POST /api/v2/orders/{id}/verify` | `{ status, reasonCode? }`; status `0` pending (send the same hash again), `1` verified, `2` failed. None of the three throws. |
| `order(orderId)` | `GET /api/v2/orders/{id}` | `Order` |
| `rate(country)` | `GET /api/v2/exchange-rate?country=…` | Gaian's `rates` array, entries as sent |
| `limits(userId, country?)` | `GET /api/v2/limits/user?userId=…` | Gaian's limits object as sent |

`Order` is `{ orderId, status, statusLabel?, depositAddress?, encodedTransaction?, memo?, tokenAddress?, settlementAmount?, settlementAmountBaseUnits?, expiresAt? }`. Only `orderId` and `status` are required, so the payout module must check the payment fields before it signs (INV-9).

Values in the answers:

- Decimals (`fiatAmount`, `settlementAmount`, `exchangeRate`, the fees, `amount`, `settlementAmountBaseUnits`) are strings, whether Gaian sent a string or a number.
- `expiresAt` is epoch milliseconds. An ISO 8601 string, Unix seconds and Unix milliseconds are all accepted.
- Fields this module does not name are dropped. Optional fields may be `null` or missing.

**Order status.** `OrderStatus` is `0 | 1 | 2 | 3 | 4 | 10 | 20 | 21 | 22 | 99`; `ORDER_STATUS` maps each code to its documented label (`pending`, `awaiting_deposit`, `payment_received`, `queued`, `processing`, `completed`, `failed`, `cancelled`, `expired`, `unknown`). A code outside the table becomes `99`. `isTerminal(status)` is true for `10`, `20`, `21` and `22`: stop polling there.

## Requests

- Headers: `X-Gaian-Key`, `X-Gaian-Signature`, `X-Gaian-Timestamp` (Unix seconds), `X-Request-ID`, `User-Agent: standby-server/1.0` (Gaian's firewall rejects default client names), `Accept: application/json`. A `POST` also carries `Content-Type: application/json`.
- Signature: `base64(HMAC-SHA256(secret, apiKey + METHOD + path + query + body + timestamp))`, no separators, the secret used as a raw string. The alphabet is URL-safe (`+` → `-`, `/` → `_`) and the `=` padding stays.
- Body: compact JSON with the top-level keys in alphabetical order. The signed string is the string that is sent. Without a body the signed part is empty, and a `POST` sends `Content-Length: 0`.
- Path ids are percent-encoded; the query is signed exactly as it is sent.
- Each request has a 10 s time limit (`AbortSignal.timeout`).

## Errors

Every failure is a `GaianError` with `status`, `code`, `message` and `retryable`.

| Case | `status` | `code` | `retryable` |
| --- | --- | --- | --- |
| Payment API error `{ success: false, error: { code, message } }` | HTTP status | Gaian's code, e.g. `QR_INVALID` | no |
| User API error `{ message }` | HTTP status | — | no |
| Other non-2xx answer (plain text, empty body) | HTTP status | — | only for 502, 503, 504 |
| 2xx answer of an unexpected shape; the message names the field | HTTP status | — | no |
| Network failure or the 10 s limit; the original error is in `cause` | `0` | — | yes |

`retryable` means Gaian itself did not answer. Whether repeating is safe is the caller's call: `placeOrder` may have reached Gaian before a timeout.

## Not verified against the live sandbox

Verified live: the signing recipe (it passed Gaian's signature check). Everything else follows the documentation and was not compared with real sandbox answers when this module was written.

Conflicts inside the documentation:

1. **Order status.** The order sample shows `status: 0` with the label `awaiting_deposit`; the status table gives `awaiting_deposit` the code `1`. The client returns both `status` and `statusLabel` as sent.
2. **Create user.** The documentation is not consistent on whether the id arrives as `data.userId` or as a bare `{ userId }`. Both are accepted.
3. **Parse QR identity.** The prose says an identity (`userId`, `email` or `walletAddress`) is optional; the schema requires it for BR, AR, PE and BO. `parseQr` sends none, which is enough for PH and VN. The Peru fallback of SPEC §2 may need it.
4. **Sandbox KYC.** The API documentation says to submit test data to `/kyc` and expect approval within seconds. A third-party README describes a hosted KYC link instead. `submitKyc` covers the first.

Open points:

5. Whether decimals arrive as strings or numbers, and the format of `expiresAt`. Both forms are accepted.
6. The fields of a `rates` entry and of the limits object. They are passed through untyped.
7. Which payment fields `GET /api/v2/orders/{id}` repeats (`encodedTransaction`, `memo`, `depositAddress`, `tokenAddress`).
8. That `x-sandbox-outcome` belongs on Place Order and not on Verify.
9. Whether the sandbox accepts a QR Ph string. The only documented test strings are VietQR and PIX.
10. The exact error codes. `QR_INVALID`, `USER_NOT_ELIGIBLE` and `CONFLICT` come from the documentation.

Left out because nothing calls them yet: `POST /api/v2/users/{id}/wallets`, `sourceAsset` on orders, quotes by `email` or `walletAddress`, KYC images, `settlementCurrency` on the rate call.

## Files

`index.ts` (the entry: `createGaian`, input types), `request.ts` (the signed call, envelopes, `GaianError`), `sign.ts` (canonical body and signature), `schemas.ts` (zod shapes of the answers, order status).
