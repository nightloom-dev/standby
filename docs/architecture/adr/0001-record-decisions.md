# ADR-0001: Record Architectural Decisions in ADRs

- Status: accepted
- Date: 2026-12-19

## Context

Architectural decisions and cross-module interface changes need a durable written record in the repository so contributors share the same assumptions and avoid conflicting changes over time.

## Decision

Each significant architectural decision is recorded as a numbered Markdown file in `docs/architecture/adr/NNNN-slug.md` covering Context, Options (when relevant), Decision, and Consequences.

Rules become invariants in `docs/architecture/INVARIANTS.md` only when backed by an automated check (`check:`) executed by `scripts/verify`.

## Consequences

- Adding an external dependency or changing a cross-module interface contract requires an ADR.
- Architectural invariants are enforced automatically in CI via `scripts/verify`.
