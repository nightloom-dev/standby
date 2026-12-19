# Day-1 checks: results

The checks are defined in [SPEC.md](SPEC.md) §10. One row per run that changed what we know. Times are UTC.

| Check | Status | When | Evidence |
|---|---|---|---|
| 6a. Passkey wallet, deploy paid by the relay | **pass** | 2026-12-19 09:50 | `e2e/wallet.spec.ts` with `LIVE=1` on the local dev origin: one passkey on a virtual authenticator, one `POST /api/send` with `{ func, auth }`, Channels testnet answered `confirmed` in about 12 s. Deploy tx `63d4732897a171fa41ee0b90c33fcf9d621259e1d4e290f919e6d31aabcc5b9a`, wallet `CA7FC4AK3SYECPJTE2IVEIK3IYHW2P4N5UTMCIBN6SKWUPKDSECZLONQ`. The browser called no host but its own. RPC methods used through the proxy: `getLedgerEntries`, `simulateTransaction`, `getTransaction`. |
| 6b. A call with `require_auth` on the wallet, paid by the relay, from the production domain | open | — | Needs the `line` contract on testnet (N7) and the production deploy. |
| 1a. Gaian sandbox order to `completed` | blocked by Gaian | 2026-12-19 09:15–09:50 | Signing is proven: rate and `parseQr` answer 200 with the sandbox key, and the documented VietQR string parses. `POST /api/v2/users` and `GET /api/v2/users/{id}/markets` answer 502 or 503 from the gateway, and a quote for an unknown wallet answers 404 "User not found", so no user and no quote yet. A testnet payer with test USDC is ready. Retried every few minutes. |
| 1b, 1c, 2 | open | — | After 1a. |
| 7. Feed matching | **pass** | 2026-12-17, again 2026-12-19 09:26 | 13 of 13 in the Philippines box on 17.12. On the 19.12 snapshots: 114 of 118 USGS events M4.5+ of the week have an agreeing EMSC reading; the largest gaps were 7.8 s, 0.35° and 0.3 magnitude. The 4 unmatched events are M4.5–4.9; EMSC is now asked with `minmag=4.0`. |
| 3, 4, 5 | open | — | Owner `naezo`. |
