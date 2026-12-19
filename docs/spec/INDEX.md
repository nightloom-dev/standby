# INDEX: map of the spec

Who reads which piece of `SPEC.md`. In a task card use line ranges (`read: docs/spec/SPEC.md:67-91`):
headings with digits match loosely. Dates in §5, §9, §10 are replaced by `docs/TASKS.md` and
`docs/state/MILESTONES.md`. ≤6 000 characters (held by `scripts/verify`).

| SPEC section | Lines | Topic | Modules that read it | Other sources |
| --- | --- | --- | --- | --- |
| §1 Goal, user, judge view | 9-15 | the story | all | BRIEF |
| §2 Decisions | 17-28 | testnet, PH corridor, Reflector FX, settlement account, passkeys, Channels, Vercel | contracts, server, web | ARCHITECTURE.md |
| §3.1 Video | 34-44 | scenes and what must be real | web, e2e, infra (U9) | — |
| §3.2 Judge links | 46-57 | routes `/`, `/line/:id`, `/mom`, `/join`, `/family/new` | web, e2e | contracts/server-api.md |
| §3.3 Mechanism | 59-65 | event, unlock, spend, pay, replay | contracts, server, web | contracts/line.md, quake-registry.md |
| §4 Acceptance | 67-91 | AC-01..AC-14 | all | ACCEPTANCE.md |
| §5 Milestones | 93-105 | old schedule (superseded) | — | TASKS.md, MILESTONES.md |
| §6 Repo requirements | 107-126 | README order, Passport, form fields | infra (README), deploy (N8) | — |
| §7 Interfaces | 128-130 | code against contract files and mocks | all | docs/architecture/contracts/ |
| §8 Invariants | 132-147 | INV-1..INV-10 | all | INVARIANTS.md |
| §9 Cut plan | 149-158 | ZK, payers, feed, Gaian cuts | contracts, circuits, server | MILESTONES.md (new times) |
| §10 Day-1 checks | 160-174 | live probes of external APIs | server (1a-2, 6), contracts (3-5) | DAY1.md |
| §11 Out of scope | 176-185 | what we do not build | all | — |
| §12 Front end | 187-198 | style, map, motif | web | — |
| Appendix A | 200-232 | versions, ids, endpoints | all | contracts/config.md |

## By module (OWNERS)

| Module | Machine | Read first |
| --- | --- | --- |
| contracts | naezo | §2, §3.3, §4 (AC-02, 04-07, 09-11), §8 (INV-10), §10 (3-5), App. A Stellar; `contracts/line.md`, `quake-registry.md` |
| circuits, zoneproof | naezo | §3.3 Unlock, §4 (AC-05, 06), App. A ZK; `contracts/zone-proof.md` |
| chain, deploy | naezo | §2, App. A Stellar; `contracts/config.md`; TASKS N7 |
| server | unwinned | §2, §3.3, §4 (AC-01, 02, 08, 10, 13), §8 (INV-3, 9), §10 (1a-2, 6); `contracts/server-api.md`, `docs/modules/*.md` |
| web | unwinned | §3.2, §4 (AC-03, 07, 08, 11, 14), §8 (INV-7, 8), §12 |
| e2e | unwinned | §4 (L and P levels), §3.1 |
| infra | unwinned | §6, §8 (INV-1, 2, 5) |
