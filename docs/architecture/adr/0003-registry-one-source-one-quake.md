# ADR-0003: quake-registry: one non-USGS feed event backs one quake only

- Status: accepted (unwinned approve in standby-wisp-601, 2026-12-19 20:07Z)
- Date: 2026-12-19
- Machine/author: naezo
- Task: standby-a74 (from review tail standby-3co.11 of N3)

## Context

The agreement rule (quake-registry.md §5) compares an EMSC reading with the USGS primary by time,
place and magnitude only; `source_id` is not compared. Two USGS events close in time and place (a
mainshock and a quick aftershock, or USGS listing one event twice) can each be matched by the same EMSC
event. One independent observation would then confirm two quakes, and a line could unlock twice on what
only one second feed saw. N3 already refuses this (`Disagree`) and keeps a `Source(String)` key, but the
contract document does not say so.

## Options

1. Record the behaviour N3 has: a non-USGS `source_id` stored under one `quake_id` makes a reading
   with the same `source_id` under another `quake_id` fail with `Disagree`.
2. Drop the check from N3 and keep the document as it is: a second-feed event may back several quakes.
3. A new error code `SourceUsed` (5) instead of `Disagree`.

## Decision

Option 1. In `attest`, step 5, for a non-USGS feed: after `NoPrimary` and the §5 tolerance check, if
`Source(source_id)` is stored with a different `quake_id` → `Disagree`; otherwise store
`Source(source_id) = quake_id` together with the reading. The same `source_id` under the same
`quake_id` is the duplicate of step 4 and stays a silent `Ok`. USGS readings are not tracked by source:
USGS ids are the `quake_id` itself.

No new error code (option 3): for the caller both cases mean "this reading does not confirm this quake",
and `server/src/watch` handles every `attest` failure the same way (reported, not retried).

## Consequences

- Invariants: none new (the rule is tested by `cargo test -p quake-registry`).
- Dependencies: none.
- Contract `docs/architecture/contracts/quake-registry.md` (this PR): §4 step 5, §6 `Disagree`,
  §8 storage key `Source(String)` (persistent, `String` = the `quake_id`, the same 30-day extension),
  decision 13.
- `server/src/watch` (unwinned): no code change; an EMSC event that already confirmed one quake now shows
  as a failed attestation for the second one in `TickResponse`. Needs unwinned's approve
  (shared contract).
- Review tail standby-3co.11 is done by this PR.
