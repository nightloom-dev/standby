# contracts

**Purpose.** The Soroban contracts of Standby: one Cargo workspace at the repo root with four crates. Source of truth: `docs/architecture/contracts/quake-registry.md` and `line.md`. Related: ADR-0004 (line: `order_ref` once, at most 8 payers); ADR-0003 (registry `Source` key) is still in PR #25. Owner: naezo (see `OWNERS`). Paths: `contracts/`. Related ADR: ADR-0002, ADR-0004.

**Entry.** Each crate's entry is `src/lib.rs`. Tests are `src/test.rs` (`#[cfg(test)] mod test`), except `share-split`, whose tests sit at the end of `lib.rs`.

**Crates.**

| Crate | Kind | What it is |
| --- | --- | --- |
| `contracts/quake-registry` | cdylib | `__constructor(admin, watchers, threshold)`, `attest`, `get`, `readings`; types `Reading`, `Quake`; errors `UnknownWatcher, WrongFeed, NoPrimary, Disagree`; events `attested`, `confirmed`. A non-USGS `source_id` backs one quake only (`Source(String)` key, ADR-0003 in review). |
| `contracts/line` | cdylib | Every function of line.md §3 (`create_line`, `join`, `set_home`, `zone_inputs`, `unlock`, `preview`, `spend`, `settle`, views `line`, `spend_of`, `ledger`), the 13 errors of §6 and the six events of §7. Calls quake-registry through its own `RegistryClient` trait and a copy of `Quake` (same field names), Reflector through `FxClient`, USDC through the SAC token client. |
| `contracts/share-split` | no_std lib, no deps | `split(amount, weights, rooms, out)`: weight split within each payer's room, pins in rounds, remainder one stroop each in join order (line.md §5). `Split { amount, fair, pinned }`, error `InsufficientLine`. |
| `contracts/zone-check` | no_std lib | Types `Proof` and `VerificationKey` (zone-proof.md §4), re-exported by `line`. `public_inputs` and `check` come with N4, deferred by the ZK cut. |

**Current state (M1, ZK cut).** `line.unlock` checks home set, registry `get`, magnitude, `since_ms` and age, then opens the line; it does not verify the proof and does not read `Vk`. `zone_inputs` runs the `NoHome`/`NotConfirmed` checks and returns `[]`. `BadProof` is never returned. Deployed on testnet: ids in `deployments/testnet.json` (module deploy).

**Limits in code.** `MAX_PAYERS = 8` per line (fixed buffers for `share-split`, the contract has no allocator); a 9th distinct payer traps in `join`. A repeated `order_ref` traps in `spend` (`Order(String)` key). Both are in line.md §3 and §8 (ADR-0004).

**Depends on.** `soroban-sdk` 30.0.0 (workspace dependency, `testutils` in dev-dependencies only). `line` → `share-split`, `zone-check` (path deps); dev-dependency `quake-registry` for `unlock_against_real_registry`. `share-split`, `zone-check`, `quake-registry` depend on no other crate of the repo. Other crates only from `docs/architecture/deps.allow`.

**Build.** `stellar contract build` (target wasm32v1-none) writes `quake_registry.wasm` and `line.wasm`. The release profile (`opt-level = "z"`, `overflow-checks = true`, `panic = "abort"`) is in the root `Cargo.toml`.

**Notes for workers.** A change of a function, type, error or event is a contract change: ADR first, then `scripts/bindings` (module chain) in the same PR. `contracts/line/src/lib.rs` is over the ~300-line limit of ARCHITECTURE.md; put new code in a new file of the crate, not in `lib.rs`.
