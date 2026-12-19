# Interface: `quake-registry` contract

Between: `server/src/watch` ⇄ `contracts/quake-registry` ⇄ `contracts/line` (Rust, soroban-sdk 30.0.0). Built by `naezo`. `server/src/quake` (built by `unwinned`) makes the `Reading` values.
Sources: SPEC §3.3, AC-01, AC-02, §9 cut 3 and the ARCHITECTURE "Interfaces" table. Neighbours: [line.md](line.md), [server-api.md](server-api.md), [config.md](config.md).
Numbers are written Rust-style: `1_000_000` is one million.

## 1. What it does

- Watchers attest feed readings. Each watcher speaks for one feed.
- **The USGS reading is canonical.** `quake_id` is the USGS event id. A `Quake` copies its time, place, depth and magnitude from the USGS reading only. Other feeds only vote.
- A quake is confirmed when `threshold` feeds have a stored reading for it. A non-USGS reading is stored only if it agrees with the USGS reading (§5).
- `line` reads only `get`. It never sees an unconfirmed quake.

## 2. Types

Both are `#[contracttype]`.

```rust
pub struct Reading {
    pub quake_id: String, pub feed: Symbol, pub source_id: String, pub author: Symbol,
    pub time_ms: u64, pub lat_e6: i32, pub lon_e6: i32, pub depth_m: u32, pub mag_x10: u32,
}
pub struct Quake {
    pub quake_id: String, pub time_ms: u64, pub lat_e6: i32, pub lon_e6: i32, pub depth_m: u32, pub mag_x10: u32,
}
```

## 3. Encoding

`server/src/quake` encodes. The contract stores what it gets and checks only the ranges in §4.

| Field | Type | Rule | USGS feature | EMSC feature [field names unverified here] |
|---|---|---|---|---|
| `quake_id` | `String` | The USGS event id. It is the key. | `id` | the `id` of the matched USGS event |
| `feed` | `Symbol` | `usgs` or `emsc`, lower case | `usgs` | `emsc` |
| `source_id` | `String` | The event id inside its own feed | `id` | `properties.unid` |
| `author` | `Symbol` | The agency that located the event. Characters outside `[A-Za-z0-9_]` become `_`; at most 32 characters; empty becomes `unknown`. | `properties.net` | `properties.auth` |
| `time_ms` | `u64` | Origin time, milliseconds since the Unix epoch | `properties.time` | `properties.time` (ISO 8601) parsed to ms |
| `lat_e6` | `i32` | `round(degrees × 1e6)`, north positive | `geometry.coordinates[1]` | `properties.lat` |
| `lon_e6` | `i32` | `round(degrees × 1e6)`, east positive | `geometry.coordinates[0]` | `properties.lon` |
| `depth_m` | `u32` | `round(abs(depth in km) × 1000)` | `geometry.coordinates[2]` | `properties.depth` |
| `mag_x10` | `u32` | `round(magnitude × 10)` | `properties.mag` | `properties.mag` |

`round` is JavaScript `Math.round` on the IEEE-754 product. Examples: latitude `5.8123` → `5_812_300`; longitude `−125.25` → `−125_250_000`; magnitude `4.9` → `49`.

## 4. Functions

```rust
fn __constructor(env: Env, admin: Address, watchers: Map<Address, Symbol>, threshold: u32);
fn attest(env: Env, watcher: Address, reading: Reading) -> Result<(), Error>;
fn get(env: Env, quake_id: String) -> Option<Quake>;
fn readings(env: Env, quake_id: String) -> Vec<Reading>;
```

| Function | Must authorize | Reads | Writes | Errors, in check order | Events |
|---|---|---|---|---|---|
| `__constructor` | deployer | — | `Admin`, `Watchers`, `Threshold` | — | — |
| `attest` | `watcher` | `Watchers`, `Threshold`, `Readings(quake_id)`, `Quake(quake_id)` | `Readings(quake_id)`, `Quake(quake_id)` | `UnknownWatcher`, `WrongFeed`, `NoPrimary`, `Disagree` | `attested`, then `confirmed` if the threshold is reached |
| `get` | nobody | `Quake(quake_id)` | — | — | — |
| `readings` | nobody | `Readings(quake_id)` | — | — | — |

- **`__constructor`**: `watchers` maps each watcher address to its feed symbol. `threshold` is the number of feeds that must have a stored reading; it is at least 1. With two watchers it is 2 (SPEC §3.3). For SPEC §9 cut 3 it is 1 and `watchers` holds only the `usgs` watcher; the code does not change.
- **`attest`**, in this order:
  1. `watcher.require_auth()`.
  2. `watcher` is not a key of `watchers` → `UnknownWatcher`.
  3. `reading.feed` is not the feed registered for this watcher → `WrongFeed`.
  4. A reading of this feed is already stored under `reading.quake_id` → return `Ok`. Nothing is written and no event is emitted. The first reading wins.
  5. Feed `usgs`: store the reading as the primary. Any other feed: no primary is stored under `reading.quake_id` → `NoPrimary`; the reading does not agree with the primary (§5), or its `source_id` is stored under another `quake_id` (`Source`, §8) → `Disagree`; otherwise store it and `Source(source_id) = quake_id`.
  6. Emit `attested`.
  7. If the number of stored readings for this id is now `≥ threshold` and no `Quake` is stored: store `Quake` copied from the primary and emit `confirmed`.
- **`get`** returns the `Quake` only if it is confirmed; otherwise `None`. An unknown id gives `None`.
- **`readings`** returns the stored readings for the id, the USGS one first, then the others in the order they were attested. An unknown id gives an empty vector.

Traps (host error, no contract error code): missing authorization; `threshold = 0`; `lat_e6` outside `−90_000_000..=90_000_000`; `lon_e6` outside `−180_000_000..=180_000_000`. The range check protects the cos table lookup in `line` (zone-proof.md §2).

## 5. Agreement rule

A non-USGS reading `r` agrees with the primary USGS reading `p` when all four hold. Every bound is inclusive.

| Quantity | Condition | In feed units |
|---|---|---|
| Time | `abs(r.time_ms − p.time_ms) ≤ 60_000` | 60 s |
| Latitude | `abs(r.lat_e6 − p.lat_e6) ≤ 1_000_000` | 1.0° |
| Longitude | `abs(r.lon_e6 − p.lon_e6) ≤ 1_000_000` | 1.0° |
| Magnitude | `abs(r.mag_x10 − p.mag_x10) ≤ 5` | 0.5 |

- Depth, `author` and `source_id` are not compared.
- The longitude difference is the plain difference. There is no wrap at the antimeridian.
- A reading that fails is not stored. It can never confirm (AC-02). A later, corrected reading of the same feed may be attested.
- `server/src/quake` uses the same four conditions to pick the EMSC match for a USGS event, so it does not send readings that will fail.

## 6. Errors

`#[contracterror] pub enum Error`, `u32` codes.

| Code | Name | Returned by | When |
|---|---|---|---|
| 1 | `UnknownWatcher` | `attest` | `watcher` is not in the watcher set. |
| 2 | `WrongFeed` | `attest` | `reading.feed` is not this watcher's own feed. |
| 3 | `NoPrimary` | `attest` | A non-USGS reading names a `quake_id` that has no USGS reading yet. |
| 4 | `Disagree` | `attest` | A non-USGS reading is outside a tolerance of §5, or its `source_id` already backs another `quake_id` (ADR-0003). |

## 7. Events

Declared with `#[contractevent]`. Every event has exactly two topics: the event name as a `Symbol`, then `quake_id: String`. The data is a map keyed by field name.

| Event | Emitted when | Data fields |
|---|---|---|
| `attested` | A reading is stored (step 6) | `feed: Symbol`, `source_id: String` |
| `confirmed` | The quake becomes confirmed (step 7), once per quake | `quake: Quake` |

The hash of the transaction that emitted `confirmed` is the `txHash` shown by `GET /api/feed` (server-api.md).

## 8. Storage

| Key | Kind | Holds |
|---|---|---|
| `Admin` | instance | `Address` |
| `Watchers` | instance | `Map<Address, Symbol>` |
| `Threshold` | instance | `u32` |
| `Readings(String)` | persistent | `Vec<Reading>` for one `quake_id`, the primary first |
| `Quake(String)` | persistent | `Quake`, present only when confirmed |
| `Source(String)` | persistent | the `quake_id` a non-USGS `source_id` backs (ADR-0003) |

Every write extends the entry it touched and the instance to at least 30 days. A quake matters to `line` for `max_age_secs` (7 days).

## 9. Who calls what

| Caller | Call | Signed by |
|---|---|---|
| `server/src/watch` | `attest` with feed `usgs` | the USGS watcher account (`watchers.usgs` in config.md) |
| `server/src/watch` | `attest` with feed `emsc` | the EMSC watcher account (`watchers.emsc`) |
| `server/src/feed`, web | `get`, `readings`, `confirmed` events | nobody (simulation, `getEvents`) |
| `contracts/line` | `get` inside `zone_inputs` and `unlock` | nobody |

## Decisions made here

1. Error codes are 1–4 in the order of the ARCHITECTURE list.
2. `Quake` has the six fields of §2, all copied from the USGS reading.
3. A second reading for the same `(quake_id, feed)` is a silent no-op that returns `Ok`. The first reading wins; later USGS revisions are ignored.
4. A disagreeing reading makes `attest` fail with `Disagree` and is not stored.
5. `threshold` counts stored readings, the USGS one included.
6. Both events have two topics (name, `quake_id`) and a data map. `confirmed` carries one field, `quake`.
7. `author` is USGS `properties.net` or EMSC `properties.auth`, cleaned to a `Symbol` as in §3. `source_id` is USGS `id` or EMSC `properties.unid`.
8. `depth_m` uses the absolute value of the depth. Rounding is JavaScript `Math.round`.
9. Out-of-range coordinates and `threshold = 0` trap; there are no error codes beyond the four.
10. The longitude difference has no antimeridian wrap, the same as the radius check.
11. `admin` is stored and no function uses it. The watcher set and the threshold cannot change after deploy.
12. Storage keys and the 30-day extension of §8.
13. One non-USGS feed event backs one quake only: the same `source_id` under a second `quake_id` is `Disagree` (ADR-0003).

## Open questions

1. None found between SPEC and ARCHITECTURE for this contract.
2. To confirm on recorded fixtures (not a contradiction): the EMSC JSON field names in §3 (`unid`, `auth`, `lat`, `lon`, `depth`, `mag`, `time`) were not checked here.
