# ADR-0006: Look Up Spends by the `Order(order_ref)` Ledger Entry Instead of `spent` Events

- Status: accepted
- Date: 2026-12-20
- Author: unwinned

## Context

Following ADR-0004, the `line` contract stores a persistent `Order(String)` entry mapping each
`order_ref` to the `spend_id` of the first spend with that reference, and traps on duplicate
`order_ref` values. The server (`server/src/chain/index.ts`, `spendByOrderRef`) reads this entry
directly via `getLedgerEntries`.

Earlier contract docs still described scanning `spent` events (`line.md` §7 and `server-api.md` §7,
steps 5.2 and 6.1, plus decision 12). RPC nodes only retain contract events for roughly 7 days,
whereas the persistent `Order(order_ref)` ledger entry stays available for the contract's lifetime.

## Options

1. Update contract docs to reflect the `Order(order_ref)` lookup already used by the server.
2. Revert the server to scanning `spent` events, accepting the ~7-day RPC retention window and
   duplicating data already stored by the contract.

## Decision

Option 1. Update `docs/architecture/contracts/line.md` §7 and `docs/architecture/contracts/server-api.md`
§7 (steps 5.2, 6.1) and decision 12 so they specify direct lookup via `Order(order_ref)` and
requiring a single `spent` event in the spend transaction. No code changes are needed.

## Consequences

- Invariants: unchanged.
- Dependencies: none.
- Affected docs: `docs/architecture/contracts/line.md` §7 and
  `docs/architecture/contracts/server-api.md` §7 and decision 12.
