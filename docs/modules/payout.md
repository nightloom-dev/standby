# payout

**Purpose.** `GET /api/rate` and the pay flow `/api/pay/*` of [server-api.md](../architecture/contracts/server-api.md) §7: quote and order at Gaian, the checks of mom's `line.spend`, the settlement account's payment of Gaian's transaction (INV-9), Gaian's `verify`, and `line.settle` on a terminal order status. Stateless: every request reads Gaian and the chain again.

**Entry.** `server/src/payout/index.ts`: `createPayout(deps)` returns `{ rate, quote, order, send, status }`, one handler per route, each resolving with a `Response`. The router in `server/src/index.ts` checks `Origin` before the body is read, parses the JSON body (not JSON → `undefined` → 400) and calls them. Also exported: `chainNotDeployed`, `createSettlementSigner`, `createPaymentRpc` and the types of the ports.

**Deps (`PayoutDeps`).**

| Field | What it is |
| --- | --- |
| `gaian` | The client of `server/src/gaian` (only `parseQr`, `quote`, `placeOrder`, `verifyOrder`, `order`, `rate`); `null` when `GAIAN_API_KEY` or `GAIAN_API_SECRET` is unset → 500 `INTERNAL`. |
| `gaianUserId` | `GAIAN_USER_ID`; unset → `/api/pay/quote` answers 500 `INTERNAL`. |
| `chain` | The chain port `ChainPort` (below). The router wires `chainNotDeployed` until `packages/chain` has the bindings. |
| `deployment` | Reads `line`, `usdcSac`, `settlement` from `deployments/testnet.json`. Any of them null → every pay route answers 500 `INTERNAL` ("not deployed") and calls nobody. |
| `payments` | `PaymentRpc`: `status(hash)` (RPC `getTransaction`) and `submit(envelope, hash)` (RPC `sendTransaction`, then `getTransaction` every 1 s, 8 times). Straight to `STELLAR_RPC_URL`, never through `/api/rpc`. Each RPC call stops after 8 s. |
| `sign` | `createSettlementSigner(SETTLEMENT_SECRET)`: the seed is read once, at start, and lives only in this closure. |
| `now` | Clock, epoch ms; default `Date.now`. |

## Chain port

Units: amounts are stroops as `bigint`; ids are the contract's `u32`; addresses are strkeys; hashes are 64 lower-case hex. A contract error the flow handles is a result; any other failure rejects and the route answers 502 `UPSTREAM`.

```ts
type ChainPort = {
  preview(lineId: number, amount: bigint): Promise<{ ok: true; shares: ChainShare[] } | { ok: false; error: PreviewError }>;
  transactionEvents(txHash: string): Promise<{ status: "SUCCESS" | "FAILED" | "NOT_FOUND"; spent: SpentEvent[]; transfers: TransferEvent[] }>;
  spendByOrderRef(orderRef: string): Promise<number | null>; // [spent, *] filter; lowest spend_id if several
  spendStatus(spendId: number): Promise<"Pending" | "Paid" | "Refunded" | null>; // null = NotFound
  settle(spendId: number, paid: boolean): Promise<{ ok: true; txHash: string } | { ok: false; error: "NotFound" | "AlreadySettled" }>;
  settleTxHash(spendId: number): Promise<string | null>; // tx of the `settled` event; null if the RPC no longer serves it
};
// ChainShare = { payer, amount, fair }; SpentEvent = { contractId, spendId, orderRef, shares };
// TransferEvent = { contractId, from, to, amount }. Events of every contract are listed; payout filters by contract id.
```

`settle` must not use the settlement account as the transaction's source: that moves its sequence number and kills Gaian's XDR of any open order (server-api.md, open question 5). The settlement key signs only the authorization entry. The implementation needs that signature from this module (a second method on the signer); it must not read `SETTLEMENT_SECRET` again.

## Routes

**`GET /api/rate?country=PH`** → `RateResponse`. Takes the Gaian rate entry with this `country`, or the only entry when it names none; reads `fiatCurrency` or `currency`, `exchangeRate` or `rate` (the entry shape is unverified). Anything else → 502 `UPSTREAM`.

**`POST /api/pay/quote`** → `PayQuoteResponse`. Body schema; `parseQr` (`isValid: false` → 422 `QR_INVALID`, no country → `UPSTREAM`); `quote` with `fromAddress` = settlement and the parsed country; `settlementAmount` to stroops, exact (finer than a stroop or not positive → `UPSTREAM`); simulate `line.preview(lineId, amountStroops)`: a contract error answers 409 with its name, before any order exists (AC-09, AC-11).

**`POST /api/pay/order`** → `PayOrderResponse`. `placeOrder` (`simulate: "fail"` → header `x-sandbox-outcome: fail`). Then the XDR checks below run on the new order, without signing: an order the key would refuse is answered `UPSTREAM` now, before mom signs a spend for it.

**`POST /api/pay/send`** → `PaySendResponse`. In this order; nothing is signed before step 4:

1. Gaian `order(orderId)`. Unknown → 404 `NOT_FOUND`. If Gaian's XDR passes the checks of step 3 and `getTransaction(hash)` is `SUCCESS`, an earlier request already paid: go straight to step 5, whatever the spend has become since (a repeat after settle answers the landed hash). Nothing is signed.
2. Spend checks (`spend.ts`), any failure → 409 `SPEND_MISMATCH`: `getTransaction(spendTxHash)` is `SUCCESS`; exactly one `spent` event from the deployment's `line` with `order_ref = orderId`; its shares sum to `settlementAmount × 10^7`; the `transfer` events of the deployment's `usdcSac` into `settlement` sum to the same; `spendByOrderRef(orderId)` is this `spend_id` (the spend step 6 will settle); `spend_of(spend_id)` is `Pending`. Integer stroops only.
3. XDR checks (`xdr.ts`, pure; their result is the one of step 1), any failure → 409 `XDR_MISMATCH`:
   1. the order has `encodedTransaction`, `depositAddress`, `memo`, `tokenAddress`, `settlementAmount` (none null or empty), and `settlementAmount` is a positive whole number of stroops;
   2. `encodedTransaction` decodes and is canonical base64 (re-encoding gives the same string), so the bytes checked are the bytes signed;
   3. a plain v1 envelope: no fee bump, no v0, no signature yet;
   4. transaction source = `settlement`, a plain `G…` account (not muxed);
   5. fee ≤ 1 000 000 stroops (0.1 XLM);
   6. preconditions are plain time bounds (no ledger bounds, sequence conditions or extra signers); `minTime` ≤ now + 60 s; `maxTime` set and ≤ now + 1 h;
   7. no Soroban data;
   8. memo is `MEMO_TEXT` and its bytes equal the order's `memo`;
   9. exactly one operation, a `payment` (a path payment, merge, set-options or anything else fails); an operation source, if any, is `settlement`;
   10. destination = the order's `depositAddress`, exactly (a muxed form fails);
   11. asset: its testnet contract id equals the deployment's `usdcSac` (pins code and issuer), and the order's `tokenAddress` names it as the SAC id, `USDC:<issuer>` or the bare issuer;
   12. amount = `settlementAmount` in stroops, as `bigint`.
   The hash is computed with the testnet passphrase, the only one the module knows.
4. The payment was `FAILED` on-chain → 502 `UPSTREAM`. The order must be open (an allow-list): code `0` or `1` and label `pending` or `awaiting_deposit` (or no label); any other code, label or pair → 409 `CONFLICT`. `maxTime` passed → 409 `XDR_MISMATCH`. Then the signer checks the key (below), adds one signature to the unchanged transaction, and `submit` sends it. `sendTransaction` `ERROR` is success only if that same hash has landed meanwhile; otherwise it, `TRY_AGAIN_LATER`, a `FAILED` result or no ledger after 8 s → `UPSTREAM`.
5. Gaian `verifyOrder(orderId, hash)`; its `status` is returned as is (0 = not seen yet: repeat the request).

**`GET /api/pay/:orderId`** → `PayStatusResponse`. Gaian `order` (unknown → 404). The label is Gaian's `statusLabel`, else the documented label of `status`. The order's state counts only when code and label agree: open (`0`/`1` with `pending`/`awaiting_deposit`), completed (`10` with `completed`), closed (`20`, `21`, `22` with `failed`, `cancelled`, `expired`); any other pair is "other". `paymentTxHash` is the hash of Gaian's XDR when it passes the XDR checks and `getTransaction` says `SUCCESS`, else null. Our payment *cannot land* when Gaian's XDR passes the checks, `getTransaction` does not find it in a ledger, and now > `maxTime` + 60 s (the margin for the ledger's clock). No XDR that passes the checks proves nothing: `/api/pay/order` ran the same checks and a passing XDR keeps passing, so Gaian dropped or changed the fields, and the payment may have been signed. The spend is `spendByOrderRef(orderId)`; none → `pending`, `spendId: null`. A `Pending` spend:

| Order | Our payment | Action | `outcome` |
| --- | --- | --- | --- |
| completed | in a ledger | `settle(paid = true)` | `paid` |
| completed | not in a ledger | nothing; a warning is logged | `pending` |
| closed | cannot land | `settle(paid = false)`, the refund (AC-10) | `refunded` |
| closed | not in a ledger, can still land | nothing (a send may still be on its way) | `pending` |
| closed | in a ledger, or no XDR that passes the checks | nothing: a refund could pay twice | `review` |
| open or other | any | nothing | `pending` |

`AlreadySettled` counts as success and the status is read again. A spend already `Paid` or `Refunded` is reported as such; `settleTxHash` comes from the settle call or from `settleTxHash(spendId)`. `review` is the one value added to `PayStatusResponse.outcome`: the web shows "needs review", and a person decides with Gaian. `review` is not a guarantee against every double payout: see "RPC retention" below.

**Errors.** `{ error: { code, message } }` with the status of `errorStatus`. Gaian's `QR_INVALID`, `USER_NOT_ELIGIBLE` and `CONFLICT` keep their code; Gaian's 404 on `placeOrder` and `order` is `NOT_FOUND`; any other Gaian failure is `UPSTREAM`. Any failure the module does not know is thrown to the router, which logs it and answers a bare 500.

## Settlement key

- `createSettlementSigner(secret)` decodes the seed once. Missing, not a seed, or its public key not equal to the deployment's `settlement` → the signer throws 500 `INTERNAL`, so nothing is signed. The comparison runs on every signature, against the deployment read by that request.
- It signs only a `CheckedPayment`, a branded type that only `checkPaymentXdr` returns.
- The seed is never logged and no message is built from it; the SDK's decode error is dropped. Tests assert that no response body, thrown message or logged error contains it.

## Limits of the design

- **One order at a time.** Gaian's XDR is sourced from the settlement account and fixes its next sequence number. Two open orders carry the same number, so only one of them can land; the other fails `txBadSeq` and is refunded once Gaian closes it. The demo runs one order at a time.
- **`order_ref` uniqueness belongs in the contract.** `line.spend` does not refuse a repeated `order_ref` (line.md decision 17). The server pays only for the lowest `spend_id` with the order's ref (step 2), so a second spend with the same ref is never paid, settled or refunded, and its USDC stays in the settlement account. `spend` should refuse a repeated `order_ref`; the contract owner is asked.
- **RPC retention.** "Cannot land" reads `getTransaction`, which forgets a transaction after the RPC's retention window (about a day by default). A `GET` after that window sees a payment that did land as not landed, and a closed order is then refunded although Gaian was paid. For the demo this is safe: one order at a time and the web's 2 s polling settle every spend within seconds. The later fix: one `getLedgerEntries` read of the settlement account; if its current sequence number is at or past the XDR's `seqNum`, that number is used up and the payment cannot land any more (and may have landed), so the order goes to `review` instead of a refund unless `getTransaction` shows the payment failed.
- **No lock.** The step-1 and step-6 guards close the double payout for a send that timed out or raced the order's expiry; two sends of the same order sign the same transaction, which lands once.

## Not verified until a live run

- That Gaian's `GET /api/v2/orders/{id}` repeats `encodedTransaction`, `memo`, `depositAddress`, `tokenAddress` (gaian.md, open point 7). If not, `send` answers `XDR_MISMATCH` and `status` never names the payment.
- The form of `tokenAddress` for Stellar, the time bounds and fee of Gaian's XDR (a life over 1 h or a fee over 0.1 XLM is refused), and the shape of a rate entry.
- That `x-sandbox-outcome` belongs on Place Order (server-api.md, open question 7).
- Timing: a slow ledger can push `/api/pay/send` past 10 s; the web then repeats it, which is safe.
- How the bindings decode SAC `transfer` events (topics `transfer, from, to`, data the amount) for `transactionEvents`.

## Files

`index.ts` (entry, rate, quote, order), `send.ts`, `status.ts`, `spend.ts` (spend checks), `xdr.ts` (XDR checks, pure), `settlement.ts` (the key), `submit.ts` (RPC submission), `chain.ts` (the port and `chainNotDeployed`), `deps.ts`, `errors.ts`, `stroops.ts`; test fakes in `fixtures/world.ts`.
