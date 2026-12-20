# ADR-0003: `quake-registry`: One Non-USGS Feed Event Backs One Quake Only

- Status: accepted
- Date: 2026-12-19
- Author: Naezo

## Context

The agreement rule (`docs/architecture/contracts/quake-registry.md` §5) compares an EMSC reading
with the USGS primary by time, location, and magnitude only; `source_id` is not compared. Two USGS
events close in time and space (a mainshock and a quick aftershock, or a duplicate USGS listing)
could each match the same EMSC event. One independent observation would then confirm two quakes,
allowing a line to unlock twice on a single second-feed observation. The `quake-registry` contract
already prevents this with a `Source(String)` storage key returning `Disagree`, and the contract
documentation should match.

## Options

1. Document and retain the implemented behavior: a non-USGS `source_id` stored under one `quake_id`
   causes a reading with the same `source_id` under another `quake_id` to fail with `Disagree`.
2. Drop the check and allow a single second-feed event to back multiple quakes.
3. Introduce a new error code `SourceUsed` (5) instead of `Disagree`.

## Decision

Option 1. In `attest`, step 5, for a non-USGS feed: after `NoPrimary` and the §5 tolerance check,
if `Source(source_id)` is already stored with a different `quake_id`, return `Disagree`; otherwise
store `Source(source_id) = quake_id` alongside the reading. Submitting the same `source_id` under
the same `quake_id` remains an idempotent `Ok` (step 4). USGS readings are not tracked separately
because the USGS id is the `quake_id` itself.

No new error code (Option 3): for callers both cases mean "this reading does not confirm this
quake", and `server/src/watch` handles all `attest` failures uniformly (reported, not retried).

## Consequences

- Invariants: none added (covered by `cargo test -p quake-registry`).
- Dependencies: none.
- Contract doc `docs/architecture/contracts/quake-registry.md`: updated §4 step 5, §6 `Disagree`,
  §8 storage key `Source(String)` (persistent, `String` = `quake_id`, 30-day TTL extension), and
  decision 13.
- `server/src/watch`: no code change required; an EMSC event that already confirmed another quake
  appears as a failed attestation in `TickResponse`.
