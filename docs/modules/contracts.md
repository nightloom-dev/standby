# contracts

**Purpose.** The Soroban contracts of Standby: one Cargo workspace at the repo root with four crates. Source of truth: `docs/architecture/contracts/quake-registry.md` and `line.md`. Owner: naezo (see `OWNERS`). Paths: `contracts/`. Related ADR: ADR-0002.

**Entry.** Each crate's entry is `src/lib.rs`.

**Crates.**

| Crate | Kind | What it is |
| --- | --- | --- |
| `contracts/quake-registry` | cdylib | quake registry; empty constructor for now |
| `contracts/line` | cdylib | payout line; empty constructor for now |
| `contracts/share-split` | no_std lib | share split: `split` (fairness ledger over the payers' rooms), `Split` (per-payer `amount`, `fair`, `pinned`), `InsufficientLine` (error when the rooms cannot cover the amount) |
| `contracts/zone-check` | no_std lib | zone check; empty for now |

**Depends on.** `soroban-sdk` 30.0.0 (workspace dependency, `testutils` in dev-dependencies only); only crates from `docs/architecture/deps.allow`.

**Build.** `stellar contract build` (target wasm32v1-none) writes `quake_registry.wasm` and `line.wasm`. The release profile is in the root `Cargo.toml`.
