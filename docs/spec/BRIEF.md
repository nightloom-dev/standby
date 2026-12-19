# Standby Brief

Concise summary of [SPEC.md](SPEC.md) and [ARCHITECTURE.md](../architecture/ARCHITECTURE.md).

## Product

Standby is a standing emergency permission on Stellar testnet, not an upfront transfer. Family
members abroad (e.g. Ana in Madrid in EUR, Luis in Toronto in CAD, Marta in London in GBP) each
approve a capped USDC allowance to a shared `line` contract. When a real M4.5+ earthquake near
their mother's home in the Philippines is confirmed on-chain by two independent feeds (USGS and
EMSC), the line unlocks and she can pay a local merchant QR Ph through Gaian: a single `spend`
transaction pulls each sibling's proportional share via SAC `transfer_from` into a settlement
account, which settles the Gaian order. If the payout fails, one `settle` transaction refunds each
sibling's share. If no earthquake occurs, funds never leave the siblings' wallets.

Mom uses a passkey smart account (`smart-account-kit`) with fees sponsored through OpenZeppelin
Channels, requiring no seed phrase and no XLM.

## Architecture Overview

- **Soroban contracts (`contracts/`):** `quake-registry` (dual-watcher attestation and quorum
  confirmation), `line` (line creation, `join` with nested SAC `approve`, `set_home`, `unlock`,
  `preview`, `spend`, `settle`/refund, Reflector FX cap conversion), and `share-split` / `zone-check`
  libraries. Interfaces are documented under `docs/architecture/contracts/`.
- **Chain bindings (`packages/chain/`):** Generated TypeScript clients for `line` and
  `quake-registry` plus user-facing contract error messages.
- **API & Server (`packages/api/`, `server/`, `api/`):** Zod schemas shared across server and web,
  single `handle(Request)` entry served by Vercel Functions and local dev (`127.0.0.1:8787`):
  `/api/health`, `/api/rpc` (read/simulate proxy), `/api/send` (Channels relay), `/api/feed`,
  `/api/watch/tick`, `/api/rate`, `/api/pay/*`, and `/api/demo/family`.
- **Web app (`web/`):** Vite + React frontend with `/` (live earthquake feed and MapLibre dark map),
  `/line/:id`, `/mom`, `/join/:lineId`, `/family/new`, on-chain receipts linking to `stellar.expert`,
  and `REPLAY` badges whenever `quake.time_ms < line.created_ms`.
- **Hosting & CI:** Vercel Hobby deployment (`.github/workflows/deploy.yml`), verification workflow
  (`.github/workflows/verify.yml`), 5-minute watcher cron (`.github/workflows/watch.yml`), and
  manual production end-to-end tests (`.github/workflows/live-e2e.yml`).

## Acceptance and Invariants

Acceptance criteria `AC-01..AC-14` are tracked in [ACCEPTANCE.md](ACCEPTANCE.md). Machine-checked
invariants (`INV-1..INV-16`) live in [INVARIANTS.md](../architecture/INVARIANTS.md): testnet only,
no secrets in repository or browser bundle, browser RPC restricted to `/api/rpc`, fixtures excluded
from production builds, and strict server-side XDR verification before settlement signing.

## Current Scope Notes

- Quorum-only `unlock` is active on testnet while the Circom/Groth16 BN254 zone proof is on the
  roadmap ([ADR-0005](../architecture/adr/0005-zk-cut-quorum-only-unlock.md)).
- Interactive testnet demo mode (`POST /api/demo/family`) allows visitors to create a passkey
  wallet and walk through unlock, QR Ph quote, and spend on testnet ([ADR-0007](../architecture/adr/0007-demo-family-endpoint.md)).
