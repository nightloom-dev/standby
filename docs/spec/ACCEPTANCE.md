# Acceptance Scenarios

Derived from `SPEC.md` §4 (`AC-01..AC-14`).
Verification levels:
- **U** = `cargo test` or `vitest` (run via `scripts/verify` on every push)
- **L** = Playwright against local web + server on testnet
- **P** = Playwright against the deployed production URL (run manually via `LIVE=1 npx playwright test` or `.github/workflows/live-e2e.yml`)

### AC-01: Feed
- Then: every marker on `/` matches the USGS/EMSC JSON, shows its feeds, and links confirmed events to the registry transaction.
- U: `server/src/quake/index.test.ts`, `server/src/quake/match.test.ts`, `server/src/feed/index.test.ts`.
- P: `e2e/ac-13.spec.ts`.

### AC-02: Confirm
- Then: a matching USGS + EMSC pair is attested and `quake_registry.get(id)` returns it; USGS-only or out-of-tolerance readings never confirm.
- U: `server/src/watch/index.test.ts`, `cargo test -p quake-registry`.

### AC-03: Mom Onboarding
- Then: "Create wallet" deploys a passkey smart account on testnet; "home" stays local on the device and `set_home` lands; no request carries coordinates or salt.
- L / P: `e2e/wallet.spec.ts`, `e2e/ac-13.spec.ts`.

### AC-04: Line and Join
- Then: `usdc.allowance(payer, line)` equals each chosen allowance; caps in EUR/CAD/GBP convert to USDC via Reflector with a price ≤15 min old.
- U: `cargo test -p line`.

### AC-05: Unlock
- Then: `unlock` opens the line (`open_until > now`) for a confirmed quake matching the rule. (Groth16 BN254 zone proof verification is deferred per ADR-0005.)
- U: `cargo test -p line`.

### AC-06: Bad Unlock
- Then: home outside the radius is rejected locally; unconfirmed, weak, old, or pre-`since` events fail with their respective contract errors.
- U: `cargo test -p line`, `web/src/zone.test.ts`.

### AC-07: Replay
- Then: an unlock with a quake older than the line displays "REPLAY · real event `<id>` · `<date>`" everywhere, derived from on-chain timestamps.
- U: `cargo test -p line`, `web/src/receipts/index.test.ts`. L / P: `e2e/screens.spec.ts`, `e2e/ac-13.spec.ts`.

### AC-08: Pay a QR
- Then: (a) quote displays PHP, `protocolFeeUsd`, `minimumFeeUsd`; (b) one `spend` tx carries three SAC transfers to settlement summing to `settlementAmount`; (c) settlement submits Gaian's XDR with the memo; (d) `verify` returns status 1; (e) order reaches terminal status; (f) `settle(paid=true)` lands; (g) receipt links all hashes.
- U: `server/src/payout/*.test.ts`. L / P: `e2e/screens.spec.ts`, `e2e/ac-13.spec.ts`.

### AC-09: Shortfall
- Then: remaining payers cover a short payer within their caps, shares sum exactly to the amount in stroops, and the fairness ledger records the difference; uncoverable amounts return `InsufficientLine` before any Gaian order.
- U: `cargo test -p share-split`, `cargo test -p line`.

### AC-10: Refund
- Then: a terminal failed/cancelled/expired order whose payment cannot land triggers `settle(paid=false)` returning each share and restoring the line's used amount ("Refunded"); a `failed` payout after payment landed triggers `settle(paid=false)` advanced from settlement float (`DAY1.md`, check 1c); cancelled/expired orders with a landed payment or lost XDR display "Needs review".
- U: `server/src/payout/status.test.ts`, `server/src/payout/index.test.ts`, `cargo test -p line`. L / P: `e2e/screens.spec.ts`, `e2e/ac-13.spec.ts`.

### AC-11: Limits
- Then: spending above the remaining limit or after `open_until` returns `OverLimit` or `LineClosed`; the web simulates `preview` before requesting a Gaian order.
- U: `cargo test -p line`. L: `e2e/screens.spec.ts`.

### AC-12: No Secrets in Client
- Then: `web/dist` contains no secret seed, `GAIAN_`, `SECRET`, `CHANNELS`, or secret-named `VITE_*`; browser RPC traffic goes exclusively to `/api/rpc`.
- U: `scripts/scan-bundle.mjs` and `scripts/invariants`. P: network log assertions in `e2e/ac-13.spec.ts`.

### AC-13: Live Path on Production
- Then: `/api/health` returns `network: testnet`, latest ledger, contract IDs, and settlement USDC balance; replay flow AC-07 → AC-08 → AC-10 runs end to end on the deployed URL.
- P: `e2e/ac-13.spec.ts` (run manually or via `.github/workflows/live-e2e.yml`).

### AC-14: Accessibility & Responsive Layout
- Then: `/`, `/line/:id`, and `/mom` have zero serious or critical axe violations at 390, 768, and 1440 px widths.
- L: `e2e/ac-14.spec.ts` and `e2e/screens.spec.ts` with `@axe-core/playwright`.
