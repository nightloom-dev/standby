# Interface: `line` contract

Between: web, server ⇄ `contracts/line` (Rust, soroban-sdk 30.0.0). Built by `naezo`. Called by `web/` and `server/` through the `packages/chain` bindings.
Sources: SPEC §3.3, §4, §8, §9 and the ARCHITECTURE "Interfaces" table. Neighbours: [quake-registry.md](quake-registry.md), [zone-proof.md](zone-proof.md), [server-api.md](server-api.md), [config.md](config.md).
Numbers are written Rust-style: `10_000_000` is ten million.

## 1. Units and encodings

| Thing | Type | Rule |
|---|---|---|
| USDC amount | `i128` | Stroops, 7 decimals: 1 USDC = `10_000_000`. Applies to `limit`, `used`, `amount`, `allowance`, `fair`, `drawn`, `delta`. |
| Cap amount | `i128` | 7 decimals of the cap currency: 100 EUR = `1_000_000_000`. |
| Currency | `Symbol` | Reflector FX ticker in upper case (`EUR`, `CAD`, `GBP`, …) or `USD`. |
| Reflector price | `i128` | USD per 1 unit of the currency, 14 decimals. |
| `now_s`, `now_ms` | `u64` | `now_s = env.ledger().timestamp()` (Unix seconds). `now_ms = now_s × 1000`. |
| `*_ms` | `u64` | Unix milliseconds. |
| `*_secs` | `u64` | Seconds. |
| `open_until` | `u64` | Unix seconds. `0` = never unlocked. The line is open while `now_s < open_until`. |
| `min_mag_x10` | `u32` | Magnitude × 10, same encoding as `Quake.mag_x10`. |
| `radius_km` | `u32` | Whole kilometres. |
| `weight_bps` | `u32` | Relative weight, `1..=10_000`. |
| `line_id`, `spend_id` | `u32` | Each counts from 1. Spend ids are global, not per line. |
| `order_ref` | `String` | The Gaian order id, stored and emitted unchanged. |
| Division | — | Integer division of non-negative values (rounds down). |

## 2. Types

All are `#[contracttype]`. `Proof` and `VerificationKey` are defined in `zone-check`; their byte layout is in zone-proof.md §4.

```rust
pub struct Rule { pub min_mag_x10: u32, pub radius_km: u32, pub open_secs: u64, pub since_ms: u64, pub max_age_secs: u64 }
pub struct Cap { pub currency: Symbol, pub amount: i128 }
pub struct Share { pub payer: Address, pub amount: i128, pub fair: i128 }
pub struct Proof { pub a: BytesN<64>, pub b: BytesN<128>, pub c: BytesN<64> }
pub struct Payer { pub payer: Address, pub weight_bps: u32, pub cap: Cap }
pub struct LineView {
    pub line_id: u32, pub owner: Address, pub recipient: Address, pub rule: Rule,
    pub limit: i128, pub used: i128, pub home: Option<BytesN<32>>,
    pub created_ms: u64, pub open_until: u64, pub payers: Vec<Payer>,
}
pub enum SpendStatus { Pending = 0, Paid = 1, Refunded = 2 }
pub struct SpendView {
    pub spend_id: u32, pub line_id: u32, pub amount: i128, pub order_ref: String,
    pub shares: Vec<Share>, pub status: SpendStatus,
}
pub struct LedgerEntry { pub payer: Address, pub drawn: i128, pub delta: i128 }
```

- `payers`, `shares` and the result of `ledger` are in join order and hold one entry per payer of the line.
- `Share.amount` is what the payer pays in this spend. `Share.fair` is their share by weight alone (§5).
- `LedgerEntry.drawn` is the payer's net total taken in this line. `LedgerEntry.delta` is the fairness ledger: the sum of `amount − fair`. Refunded spends count in neither.
- `used` is the line's net total spent. Refunds lower it. Nothing else resets it.
- `Rule.max_age_secs`: callers pass `604_800` (7 days, AC-05).

## 3. Functions

```rust
fn __constructor(env: Env, admin: Address, usdc: Address, registry: Address, fx: Address, settlement: Address, vk: VerificationKey);
fn create_line(env: Env, owner: Address, recipient: Address, rule: Rule, limit: i128) -> u32;
fn join(env: Env, line_id: u32, payer: Address, weight_bps: u32, cap: Cap, allowance: i128, live_until_ledger: u32) -> Result<(), Error>;
fn set_home(env: Env, line_id: u32, commitment: BytesN<32>) -> Result<(), Error>;
fn zone_inputs(env: Env, line_id: u32, quake_id: String) -> Result<Vec<U256>, Error>;
fn unlock(env: Env, line_id: u32, quake_id: String, proof: Proof) -> Result<(), Error>;
fn preview(env: Env, line_id: u32, amount: i128) -> Result<Vec<Share>, Error>;
fn spend(env: Env, line_id: u32, amount: i128, order_ref: String) -> Result<u32, Error>;
fn settle(env: Env, spend_id: u32, paid: bool) -> Result<(), Error>;
fn line(env: Env, line_id: u32) -> Result<LineView, Error>;
fn spend_of(env: Env, spend_id: u32) -> Result<SpendView, Error>;
fn ledger(env: Env, line_id: u32) -> Result<Vec<LedgerEntry>, Error>;
```

| Function | Must authorize | Reads | Writes | Errors, in check order | Event |
|---|---|---|---|---|---|
| `__constructor` | deployer | — | `Config`, `Vk`, `NextLine`, `NextSpend` | — | — |
| `create_line` | `owner` | `NextLine` | `Line(id)`, `NextLine` | — | `line_created` |
| `join` | `payer` | `Line`, Reflector | `Line` (payers); SAC allowance | `NotFound`, `UnknownCurrency` | `joined` |
| `set_home` | the line's `recipient` | `Line` | `Line` (home) | `NotFound` | `home_set` |
| `zone_inputs` | nobody | `Line`, registry `get` | — | `NotFound`, `NoHome`, `NotConfirmed` | — |
| `unlock` | nobody: the watcher quorum is the authorization (quorum-only mode, ADR-0005) | `Line`, registry `get` (`Vk` once ZK proofs are enabled) | `Line` (`open_until`) | `NotFound`, `NoHome`, `NotConfirmed`, `BelowMagnitude`, `BeforeSince`, `TooOld`, `BadProof` | `unlocked` |
| `preview` | nobody | `Line`, Reflector, SAC `balance` and `allowance` | — | `NotFound`, `LineClosed`, `OverLimit`, `UnknownCurrency`, `StaleRate`, `InsufficientLine` | — |
| `spend` | the line's `recipient` | same as `preview` | `Line` (`used`, `drawn`, `delta`), `Spend(id)`, `NextSpend`, `Order(order_ref)`; SAC balances and allowances | same as `preview` | `spent` |
| `settle` | `settlement` | `Spend`, `Line` | `Spend` (status); on refund also `Line` and SAC balances | `NotFound`, `AlreadySettled` | `settled` |
| `line`, `ledger` | nobody | `Line` | — | `NotFound` | — |
| `spend_of` | nobody | `Spend` | — | `NotFound` | — |

Rules per function:

- **`create_line`** stores a line with `used = 0`, `open_until = 0`, `home = None`, `created_ms = now_ms` and no payers. It returns the new `line_id`.
- **`join`**
  1. If `cap.currency` is not `USD` and `fx.lastprice(Asset::Other(cap.currency))` is `None` → `UnknownCurrency`. Staleness is not checked here.
  2. Calls `usdc.approve(payer, line, allowance, live_until_ledger)`. The payer's one signature covers `join` and this nested call.
  3. Appends the payer. If the payer is already in the line, their `weight_bps` and `cap` are replaced in place; `drawn` and `delta` are kept.
- **`set_home`** stores the commitment (zone-proof.md §3). A later call replaces it.
- **`zone_inputs`** returns the five public inputs `[commitment, lat0, lon0, cosK, radius]` for this line and quake (zone-proof.md §2). The prover must use exactly these values. Under the ZK cut (ADR-0005) it returns `[]` after its three checks.
- **`unlock`** reads `quake = registry.get(quake_id)` and checks, in this order:
  1. the line has a home, else `NoHome`; `quake` is `Some`, else `NotConfirmed`;
  2. `quake.mag_x10 ≥ rule.min_mag_x10`, else `BelowMagnitude`;
  3. `quake.time_ms ≥ rule.since_ms`, else `BeforeSince`;
  4. `now_ms − quake.time_ms ≤ rule.max_age_secs × 1000` (a quake time in the future counts as age 0), else `TooOld`;
  5. `zone_check::check(&env, &vk, &home, quake.lat_e6, quake.lon_e6, rule.radius_km, &proof)` is `true`, else `BadProof`. The contract builds the public inputs from its own storage (INV-10). **Skipped under the ZK cut (ADR-0005):** `proof` is ignored and the zone is not checked; callers pass a zero `Proof`.
  Then `open_until = now_s + rule.open_secs`. The event carries `replay = quake.time_ms < created_ms`.
- **`preview`** runs steps 1–4 of `spend` and returns the shares. It moves nothing.
- **`spend`**
  1. `now_s < open_until`, else `LineClosed`.
  2. `used + amount ≤ limit`, else `OverLimit`.
  3. For each payer in join order, convert the cap (§4): `UnknownCurrency` or `StaleRate`.
  4. Compute rooms and split `amount` (§5): `InsufficientLine`.
  5. For each share with `amount > 0`: `usdc.transfer_from(line, payer, settlement, share.amount)`. All transfers are in this one transaction.
  6. `used += amount`; per payer `drawn += share.amount` and `delta += share.amount − share.fair`; store the spend as `Pending`; return its `spend_id`.
- **`settle`** fails with `AlreadySettled` unless the spend is `Pending`.
  - `paid = true`: status becomes `Paid`. Nothing moves.
  - `paid = false`: for each share with `amount > 0`, `usdc.transfer(settlement, payer, share.amount)`; step 6 of `spend` is reversed (`used`, `drawn`, `delta`); status becomes `Refunded`. The one `settlement` signature covers the nested transfers.
  - A refund does not give back the SAC allowance that `spend` consumed.
- **Views** return the stored state. `line(id).open_until > now` is the AC-05 check.
- ZK cut applied 2026-12-20 (ADR-0005): `set_home` is still required, the web sends 32 zero bytes as the commitment and a zero `Proof`; step 5 of `unlock` is skipped and `BadProof` is not returned. The signatures do not change.

Traps (host error, no contract error code): missing authorization; `amount ≤ 0`; `limit ≤ 0`; `cap.amount ≤ 0`; `allowance < 0`; `weight_bps` outside `1..=10_000`; proof bytes that are not curve points; a failing SAC call (for example `live_until_ledger` in the past); a 9th distinct payer in `join` (at most 8); a `spend` whose `order_ref` was already spent (ADR-0004). The web validates these before it asks for a signature.

## 4. Cap conversion

For one payer, at the time of `preview` or `spend`:

- Currency `USD`: `cap_usdc = cap.amount`. The oracle is not called. 1 USD counts as 1 USDC.
- Any other currency: `p = fx.lastprice(Asset::Other(cap.currency))`.
  - `p` is `None` → `UnknownCurrency`.
  - `now_s − p.timestamp > 900` → `StaleRate` (a timestamp in the future counts as fresh).
  - `cap_usdc = cap.amount × p.price / 10^14`.

Example: cap 100 EUR, price `108_500_000_000_000` (1.085 USD) → `1_000_000_000 × 108_500_000_000_000 / 10^14 = 1_085_000_000` stroops = 108.5 USDC.

The web shows a cap in USDC by simulating `fx.lastprice` itself and applying the same formula. It reads live allowance and balance with `usdc.allowance(payer, line)` and `usdc.balance(payer)`.

## 5. Split (`share-split`)

`line` passes plain numbers to the `share-split` crate. The algorithm lives there (`docs/modules/share-split.md`); this is its contract.

| | |
|---|---|
| Inputs | `amount > 0` in stroops. For each payer, in join order: `weight_bps ≥ 1` and `room ≥ 0`. |
| Output | For each payer, in the same order: `amount` and `fair`. Or `InsufficientLine`. |
| Room | `room = max(0, min(cap_usdc − drawn, usdc.balance(payer), usdc.allowance(payer, line)))` |
| Weight split of `x` over a set `S` | `base_i = x × weight_i / W`, where `W` is the sum of weights in `S`. The remainder `x − Σ base_i` goes one stroop each to the first payers of `S` in join order. |

Steps:

1. `fair` = the weight split of `amount` over all payers.
2. If `Σ room < amount` → `InsufficientLine`.
3. Start with no payer pinned. Repeat: `left = amount − Σ room` of the pinned payers; `t` = the weight split of `left` over the payers not pinned. If every `t_i ≤ room_i`, stop: a pinned payer pays `room_i`, every other payer pays `t_i`. Otherwise pin every payer with `t_i > room_i` and repeat.

Invariants (unit tests, AC-09):

- `Σ amount_i = amount` and `Σ fair_i = amount`, exactly, in stroops.
- `0 ≤ amount_i ≤ room_i` for every payer.
- If `fair_i ≤ room_i` for every payer, then `amount_i = fair_i`.
- It fails only when `Σ room < amount`. Then nothing is transferred and nothing is written.
- Pure and deterministic: no storage, no calls, same inputs give the same output. At most one round per payer.
- With one payer (SPEC §9 cut 2) the share is `amount`.
- Over a line, `Σ delta = 0`.

Example: weights 4000 / 3500 / 2500, `amount` 100 USDC, rooms 100 / 10 / 100 USDC. `fair` = `400_000_000 / 350_000_000 / 250_000_000`. Payer 2 is pinned at `100_000_000`. The other two split `900_000_000` by 4000 : 2500 → `553_846_153 / 346_153_846`, and the one remainder stroop goes to payer 1. Shares = `553_846_154 / 100_000_000 / 346_153_846`. `delta` = `+153_846_154 / −250_000_000 / +96_153_846`.

## 6. Errors

`#[contracterror] pub enum Error`, `u32` codes.

| Code | Name | Returned by | When |
|---|---|---|---|
| 1 | `NotFound` | every function with an id | No line with this `line_id`, or no spend with this `spend_id`. |
| 2 | `NoHome` | `zone_inputs`, `unlock` | The line has no home commitment. |
| 3 | `NotConfirmed` | `zone_inputs`, `unlock` | `registry.get(quake_id)` is `None`. |
| 4 | `BelowMagnitude` | `unlock` | `quake.mag_x10 < rule.min_mag_x10`. |
| 5 | `BeforeSince` | `unlock` | `quake.time_ms < rule.since_ms`. |
| 6 | `TooOld` | `unlock` | `now_ms − quake.time_ms > rule.max_age_secs × 1000`. |
| 7 | `BadProof` | `unlock` | The proof does not verify against the inputs the contract built. Not returned under the ZK cut (ADR-0005). |
| 8 | `LineClosed` | `preview`, `spend` | `now_s ≥ open_until`. |
| 9 | `OverLimit` | `preview`, `spend` | `used + amount > limit`. |
| 10 | `InsufficientLine` | `preview`, `spend` | `Σ room < amount`. |
| 11 | `StaleRate` | `preview`, `spend` | A payer's price is older than 900 s. |
| 12 | `UnknownCurrency` | `join`, `preview`, `spend` | `lastprice` is `None` for a cap currency. |
| 13 | `AlreadySettled` | `settle` | The spend is not `Pending`. |

## 7. Events

Declared with `#[contractevent]`. Every event has exactly two topics: the event name as a `Symbol`, then `line_id: u32`. The data is a map keyed by field name.

| Event | Emitted by | Data fields |
|---|---|---|
| `line_created` | `create_line` | `owner: Address`, `recipient: Address`, `rule: Rule`, `limit: i128`, `created_ms: u64` |
| `joined` | `join` | `payer: Address`, `weight_bps: u32`, `cap: Cap`, `allowance: i128`, `live_until_ledger: u32` |
| `home_set` | `set_home` | `commitment: BytesN<32>` |
| `unlocked` | `unlock` | `quake_id: String`, `open_until: u64`, `replay: bool` |
| `spent` | `spend` | `spend_id: u32`, `shares: Vec<Share>`, `order_ref: String` |
| `settled` | `settle` | `spend_id: u32`, `paid: bool` |

The filter `[*, line_id]` returns a line's whole history. The filter `[spent, *]` returns every spend. The server does not search events for a spend: it reads the `Order(order_ref)` entry (§8, ADR-0006).

## 8. Storage and outside calls

| Key | Kind | Holds |
|---|---|---|
| `Config` | instance | `admin`, `usdc`, `registry`, `fx`, `settlement` |
| `Vk` | instance | `VerificationKey` |
| `NextLine`, `NextSpend` | instance | `u32`, the next id to issue; both start at 1 |
| `Line(u32)` | persistent | Everything in `LineView`, plus `drawn` and `delta` per payer |
| `Spend(u32)` | persistent | `SpendView` |
| `Order(String)` | persistent | the `spend_id` of the first spend with this `order_ref` (ADR-0004) |

Every write extends the entry it touched and the instance to at least 30 days.

Contracts called:

- Reflector FX (`fx`): `lastprice(asset: Asset) -> Option<PriceData>`, with `enum Asset { Stellar(Address), Other(Symbol) }` and `struct PriceData { price: i128, timestamp: u64 }` (`timestamp` in Unix seconds).
- USDC SAC (`usdc`): `approve(from, spender, amount, expiration_ledger)`, `allowance(from, spender) -> i128`, `balance(id) -> i128`, `transfer_from(spender, from, to, amount)`, `transfer(from, to, amount)`.
- Registry (`registry`): `get(quake_id: String) -> Option<Quake>` (quake-registry.md).

## Decisions made here

1. Error codes are 1–13 in the order of the ARCHITECTURE list.
2. `create_line` requires `owner` authorization. `admin` is stored and no function uses it.
3. `Rule` field types as in §2. `open_until` is in Unix seconds; a line is open while `now_s < open_until`.
4. `cap.amount` has 7 decimals, so the ARCHITECTURE formula gives stroops directly. 1 USD = 1 USDC.
5. A cap bounds `drawn` (the payer's net total in this line), not a single spend.
6. Weights are relative and divided by their sum. They need not add up to `10_000`.
7. `Share` carries `fair`. `ledger` returns `LedgerEntry { payer, drawn, delta }`. A refund reverses both numbers.
8. The split is the pin-and-resplit of §5. Remainder stroops go to the first payers in join order. Zero shares are listed and make no transfer.
9. A second `join` by the same payer replaces weight, cap and allowance.
10. `join` returns `UnknownCurrency` for an unlisted currency but does not check staleness.
11. `set_home` can be called again and replaces the commitment. The second `home_set` event is the only trace.
12. `unlock` can be called again with any eligible quake. Each call sets `open_until = now_s + open_secs`. `used` never resets, so `limit` covers the whole life of the line.
13. Check order in `unlock` and `spend` as in §3. `zone_inputs` checks only `NotFound`, `NoHome`, `NotConfirmed`.
14. Every event has two topics (name, `line_id`) and a data map. `settled` also carries `spend_id`. `joined` carries the `join` arguments.
15. Line and spend ids start at 1; spend ids are global. `SpendStatus` values are 0, 1, 2.
16. Invalid arguments trap; there are no error codes beyond the 13.
17. `order_ref` is the Gaian order id. A second `spend` with the same `order_ref` traps, so one order is paid once (ADR-0004).
18. Storage keys and the 30-day extension of §8.

## Open questions

1. SPEC AC-05 fixes the age limit at 7 days. ARCHITECTURE makes it a rule field, `max_age_secs`. This file follows ARCHITECTURE; callers pass `604_800`. Should the contract refuse a larger value?
2. Decision 11 lets the recipient move the home after a quake is confirmed. SPEC and ARCHITECTURE do not say whether the home locks. Lock it after the first `join`?
3. SPEC AC-10 says a refund restores the line's used amount. It is silent on the SAC allowance, which a refund cannot restore. Is a shrinking allowance acceptable for the demo?
