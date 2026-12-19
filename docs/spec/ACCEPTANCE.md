# Acceptance scenarios

From SPEC §4 (ids unchanged; the full Given/When/Then is in `SPEC.md:76-91`). Read-only for workers.
Levels: **U** = `cargo test` or `vitest` (in `scripts/verify`, every push); **L** = Playwright against local
web + server on testnet; **P** = Playwright against the production URL. L and P need live services, so they
are not in `scripts/verify`: `LIVE=1 npx playwright test` by hand, at each milestone and before the video.
e2e files: `e2e/ac-NN.spec.ts` (U8); planned files are marked *planned*.

### AC-01: Feed (M2)
- Then: every marker on `/` equals the USGS/EMSC JSON, shows its feeds and links confirmed events to the registry tx.
- U: `server/src/quake/index.test.ts`, `server/src/quake/match.test.ts`, `server/src/feed/index.test.ts`.
- P: `e2e/ac-01.spec.ts` *planned*.

### AC-02: Confirm (M1)
- Then: a matching USGS + EMSC pair is attested and `quake_registry.get(id)` returns it; USGS-only or out-of-tolerance readings never confirm.
- U: `server/src/watch/index.test.ts`; `cargo test -p quake-registry` *planned (N3)*.
- L: `e2e/ac-02.spec.ts` *planned*.

### AC-03: Mom onboarding (M2)
- Then: "Create wallet" makes a smart account on testnet; "home" computes the commitment in the browser and `set_home` lands; no request carries coordinates or salt.
- L: `e2e/wallet.spec.ts` (wallet half, `LIVE=1`, passed 2026-12-19 per DAY1.md); home half in `e2e/ac-03.spec.ts` *planned*.

### AC-04: Line and join (M1)
- Then: `usdc.allowance(payer, line)` equals each chosen allowance; caps in EUR/CAD/GBP show their USDC value from Reflector with a price ≤15 min old.
- U: `cargo test -p line` *planned (N6)*. L: `e2e/ac-04.spec.ts` *planned*.

### AC-05: Unlock (M1)
- Then: the proof is ready in <10 s on a mid-range phone, `unlock` succeeds, `open_until > now`.
- U: `cargo test -p line`, `-p zone-check` (real snarkjs proof) *planned (N4, N6)*; `packages/zone-proof` Node test *planned (N5)*.
- L: `e2e/ac-05.spec.ts` *planned*.

### AC-06: Bad unlock (M1)
- Then: home outside the radius fails locally; a proof for another line or quake → `BadProof`; unconfirmed, weak, old, pre-`since` events → their own errors.
- U: `cargo test -p line`, `-p zone-check` *planned (N4, N6)*.

### AC-07: Replay (M2)
- Then: an unlock with a quake older than the line shows "REPLAY · real event `<id>` · `<date>`" everywhere, from on-chain times only.
- U: `cargo test -p line` *planned*, web receipts unit test *planned (U7)*. L, P: `e2e/ac-07.spec.ts` *planned*.

### AC-08: Pay a QR (M2)
- Then: (a) quote with PHP, `protocolFeeUsd`, `minimumFeeUsd`; (b) one `spend` tx with three SAC transfers to settlement summing to `settlementAmount`; (c) settlement submits Gaian's XDR with the memo; (d) `verify` status 1; (e) order `completed` within 120 s; (f) `settle(paid=true)`; (g) the receipt links all three hashes.
- U (server side): `server/src/payout/*.test.ts`. L, P: `e2e/ac-08.spec.ts` *planned*.

### AC-09: Shortfall (M1)
- Then: others cover a short payer within caps, shares sum exactly to the amount, the ledger records it; not coverable → `InsufficientLine` before any Gaian order.
- U: `cargo test -p share-split` *planned (N2)*.

### AC-10: Refund (M2)
- Then: a terminal failed/cancelled/expired order whose payment cannot land → one `settle(paid=false)` returns each share, the line's used amount is restored, UI shows "Refunded"; a `failed` payout after our payment landed → `settle(paid=false)` from the settlement account and the receipt says Standby advanced the refund (DAY1.md, check 1c); cancelled or expired with a landed payment, or a lost XDR → "needs review".
- U: `server/src/payout/status.test.ts`, `server/src/payout/index.test.ts`; `cargo test -p line` *planned*. L, P: `e2e/ac-10.spec.ts` *planned*.

### AC-11: Limits (M1)
- Then: above the remaining limit or after `open_until` → `OverLimit` / `LineClosed`; the web finds it by simulating `preview` before asking Gaian.
- U: `cargo test -p line` *planned (N6)*. L: `e2e/ac-11.spec.ts` *planned*.

### AC-12: No secrets in the client (M0)
- Then: `web/dist` has no secret seed, `GAIAN_`, `SECRET`, `CHANNELS`, no secret-named `VITE_*`; browser RPC goes only to `/api/rpc`.
- U: verify steps `scan-bundle` (`scripts/scan-bundle.mjs`) and `spec-invariants` (`scripts/invariants`). P: network log in `e2e/ac-13.spec.ts` *planned*.

### AC-13: Live path on prod (M2)
- Then: `/api/health` shows `network: testnet`, the latest ledger, both contract ids and the settlement USDC balance; replay AC-07 → AC-08 → AC-10 passes on the production URL.
- P: `e2e/ac-13.spec.ts` *planned*, run by hand or `workflow_dispatch` at each milestone, never on every push (sandbox and Channels fair use).

### AC-14: Quality (M3)
- Then: `/`, `/line/:id`, `/mom` have no serious or critical axe violations at 390, 768 and 1440 px.
- L: `e2e/ac-14.spec.ts` with `@axe-core/playwright` *planned (U8)*.
