# ADR-0007: Enable `POST /api/demo/family` for Interactive Testnet Demo Mode

- Status: accepted
- Date: 2026-12-20
- Author: Naezo

## Context

`docs/spec/SPEC.md` §3.2 describes a "Try it as mom" interactive walkthrough: a visitor creates a
passkey smart account on their own device, pins a home near a confirmed on-chain earthquake, gets
a replay line funded by three demo payers, and runs `unlock` -> QR payment -> refund end to end.
Initially `POST /api/demo/family` was left reserved (`404 NOT_FOUND`) while `DEMO_PAYER_SECRETS`
was already defined in `.env.example`.

Without this endpoint on the live testnet deployment, a new passkey wallet on `/mom` has no family
line or test USDC, the map opens far from a confirmed event, and the payment screen has no sandbox
QR Ph preset.

## Options

1. **Expose the fixture preview (`/preview`) in production.** Fast, but violates `INV-7` (fixtures
   must not enter the production bundle) and produces no real transactions on `stellar.expert`.
2. **Enable `POST /api/demo/family` against Stellar testnet.** Reuses the `scripts/seed --recipient`
   flow, preserves `INV-7`, and exercises real passkey smart accounts, the deployed `line` contract,
   and the Gaian sandbox.

## Decision

Option 2.

- `POST /api/demo/family` accepts `{ recipient: "C..." }` (with the standard `Origin` check),
  validates the contract address, and returns `{ lineId, reused }`:
  - if `recipient` already has a funded line with payers, return it (`reused: true`);
  - if an existing line has zero payers, join the three demo payers to it;
  - otherwise create a 7-day replay line (`limit = 15 USDC` to protect the demo float) and join the
    three demo payers (`DEMO_PAYER_SECRETS`, 50/30/20% weights, EUR/CAD/GBP caps, 30 USDC allowance).
- Returns `500 INTERNAL` if `DEMO_PAYER_SECRETS` or the `line` deployment is missing, and
  `502 UPSTREAM` on RPC errors.
- In `web/`: add the "Try it as mom" entry in the Demo family card on `/`, a shortcut on `/mom` to
  pin near the latest confirmed quake and update home on standby, a "Connect 3 demo siblings"
  action when no line exists yet, and a sandbox QR Ph preset on the pay screen.

## Consequences

- Invariants: unchanged (`INV-1..INV-16` preserved; no fixtures in production).
- Dependencies: none.
- Deployment environment: Vercel Production requires `DEMO_PAYER_SECRETS` (three testnet seeds).
- Affected docs/modules: `docs/architecture/contracts/server-api.md`, `packages/api/src/`,
  `server/`, and `web/`.
