# INDEX: Specification Map

Quick reference for sections of [SPEC.md](SPEC.md).

| SPEC section | Lines | Topic | Relevant modules | Related docs |
| --- | --- | --- | --- | --- |
| §1 Goal, user, judge view | 9-15 | Product summary | all | [BRIEF.md](BRIEF.md) |
| §2 Decisions | 17-28 | Testnet, PH corridor, Reflector FX, settlement account, passkeys, Channels, Vercel | contracts, server, web | [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) |
| §3.1 Walkthrough | 34-44 | Demo flow and verified live steps | web, e2e | — |
| §3.2 Routes | 46-57 | Routes `/`, `/line/:id`, `/mom`, `/join`, `/family/new` | web, e2e | [server-api.md](../architecture/contracts/server-api.md) |
| §3.3 Mechanism | 59-65 | Event, unlock, spend, pay, replay | contracts, server, web | [line.md](../architecture/contracts/line.md), [quake-registry.md](../architecture/contracts/quake-registry.md) |
| §4 Acceptance | 67-91 | AC-01..AC-14 | all | [ACCEPTANCE.md](ACCEPTANCE.md) |
| §5 Milestones | 93-105 | Initial delivery milestones | all | — |
| §6 Repo layout | 107-126 | Deliverables and honest notes | root, docs | — |
| §7 Interfaces | 128-130 | Module contracts and fixtures | all | `docs/architecture/contracts/` |
| §8 Invariants | 132-147 | INV-1..INV-10 | all | [INVARIANTS.md](../architecture/INVARIANTS.md) |
| §9 Fallbacks | 149-158 | Scope fallback options | contracts, server | [ADR-0005](../architecture/adr/0005-zk-cut-quorum-only-unlock.md) |
| §10 Day-1 checks | 160-174 | Live integration probes | server, contracts | [DAY1.md](DAY1.md) |
| §11 Out of scope | 176-185 | Explicit non-goals | all | — |
| §12 Front end | 187-198 | Visual style, map, motif | web | — |
| Appendix A | 200-232 | Versions, IDs, endpoints | all | [config.md](../architecture/contracts/config.md) |
