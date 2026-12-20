# ADR-0004: Align Contract Docs with `line` Limits (`order_ref` Uniqueness, Max 8 Payers) and `DEPLOY_SECRET`

- Status: accepted
- Date: 2026-12-20
- Author: Naezo

## Context

The `line` contract enforces two constraints that were not documented in `docs/architecture/contracts/line.md`:
1. Repeating `spend` with an already-used `order_ref` traps via a persistent `Order(String)` key,
   whereas decision 17 originally stated uniqueness was not checked.
2. `join` traps on a 9th distinct payer (`MAX_PAYERS = 8`, fixed-size slices in `share-split`).

Because the server only pays a given Gaian order once per `order_ref`, the contract documentation
should reflect the actual on-chain behavior.

In addition, `scripts/deploy-contracts` signs deployments with `DEPLOY_SECRET` (contract admin),
and `docs/architecture/contracts/config.md` §2 requires every environment variable to be listed
both in its table and in `.env.example`.

## Options

1. Update `line.md` to document the implemented traps for duplicate `order_ref` and a 9th payer.
2. Remove the `Order(String)` check from the contract, allowing the same Gaian order to be spent
   twice on-chain.
3. Convert both traps into typed contract errors, changing the 13-error enum, generated bindings,
   and UI error texts.

## Decision

Option 1. Update `docs/architecture/contracts/line.md`:
- List a 9th distinct payer in `join` and a duplicate `order_ref` in `spend` under §3 traps.
- Note the `Order(order_ref)` write in the §3 `spend` row.
- Document the persistent `Order(String)` storage key (mapping `order_ref` to `spend_id`) in §8.
- Update decision 17 accordingly.

Add `DEPLOY_SECRET` to `docs/architecture/contracts/config.md` §2 and `.env.example` as a
scripts-only secret (never read by `server/` and not set in Vercel).

No contract code or error enum changes are required.

## Consequences

- Invariants: unchanged.
- Dependencies: none.
- Affected docs/config: `docs/architecture/contracts/line.md`, `docs/architecture/contracts/config.md` §2,
  and `.env.example`.
- Server payout callers invoke `spend` at most once per Gaian order; after a network error, callers
  inspect `Order(order_ref)` / `spend_of` or `spent` events rather than retrying blindly.
