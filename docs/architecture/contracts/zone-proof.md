# Interface: zone proof

Between: `circuits/zone` + `packages/zone-proof` (TypeScript, browser) ⇄ `contracts/zone-check` (Rust), used by `contracts/line`. Built by `naezo`. `web/` calls the TypeScript API.
Sources: SPEC §3.3, AC-03, AC-05, AC-06, INV-8, INV-10, §9 cut 1, appendix A and the ARCHITECTURE "Interfaces" table. Neighbours: [line.md](line.md), [quake-registry.md](quake-registry.md).
Numbers are written Rust-style: `90_000_000` is ninety million.

The proof says: "I know a home and a salt that hash to this line's commitment, and the home is within the line's radius of this quake's epicentre." It reveals neither the home nor the salt.

## 1. Circuit `circuits/zone`

circom 2.2.3, circomlib 2.0.5, Groth16 on BN254, snarkjs 0.7.6. `component main {public [commitment, lat0, lon0, cosK, radius]}`. The template declares its public inputs in that order, so public signal `i` is input `i` of §2. There are no outputs.

| Signal | Visibility | Meaning | Range check |
|---|---|---|---|
| `commitment` | public | Home commitment (§3) | — |
| `lat0` | public | Epicentre latitude, offset microdegrees | — |
| `lon0` | public | Epicentre longitude, offset microdegrees | — |
| `cosK` | public | `cos(epicentre latitude) × 1000` from the table | — |
| `radius` | public | Radius in microdegrees of latitude | — |
| `lat` | private | Home latitude: `home_lat_e6 + 90_000_000` | `Num2Bits(32)` |
| `lon` | private | Home longitude: `home_lon_e6 + 180_000_000` | `Num2Bits(32)` |
| `salt` | private | Random value below the field order | — |

Constraints:

1. `Poseidon(3)([lat, lon, salt]) === commitment`.
2. `dLat = lat − lat0` and `dLon = lon − lon0`, as field subtractions. Their squares equal the integer squares.
3. `lhs = (dLat × 1000)² + (dLon × cosK)²` and `rhs = (radius × 1000)²`.
4. `LessEqThan(128)([lhs, rhs]) === 1`.

Bounds: `lhs < 2^85` and `rhs < 2^112` for any `u32` `radius_km`, so both fit the 128-bit comparator. There is no wrap at the antimeridian.

Build output, committed in `circuits/zone/build/`: `zone.wasm`, `zone.zkey`, `vk.json`. Setup: single-party phase 2 on a public Hermez ptau file.

## 2. Public inputs: how the contract derives them

`zone_check::public_inputs` builds the vector from `line` storage and the registry's `Quake`. The caller of `unlock` supplies only the proof (INV-10). `line.zone_inputs` returns the same vector so the prover uses the same numbers.

| # | Input | From | Formula |
|---|---|---|---|
| 0 | `commitment` | the line's home (`set_home`) | the 32 bytes read as a big-endian integer |
| 1 | `lat0` | `Quake.lat_e6` | `lat_e6 + 90_000_000` |
| 2 | `lon0` | `Quake.lon_e6` | `lon_e6 + 180_000_000` |
| 3 | `cosK` | `Quake.lat_e6` | `COS_TABLE[(abs(lat_e6) + 500_000) / 1_000_000]` |
| 4 | `radius` | `Rule.radius_km` | `radius_km × 8983` |

`COS_TABLE[k] = round(cos(k°) × 1000)` for `k = 0..=90`, 91 entries. Anchors: `[0] = 1000`, `[10] = 985`, `[30] = 866`, `[45] = 707`, `[60] = 500`, `[90] = 0`. The index is the epicentre latitude rounded to whole degrees, sign dropped. The division is integer division.

## 3. Commitment

`commitment = Poseidon(3)(lat, lon, salt)` over the BN254 scalar field, with `lat` and `lon` in the offset encoding of §1.

- Off-chain: `poseidon-lite` `poseidon3([lat, lon, salt])`. A test keeps it equal to the circuit.
- On-chain form: `BytesN<32>`, the value as 32 big-endian bytes. It goes to `line.set_home`.
- `salt`: 31 random bytes read as a big-endian integer. This is always below the field order.
- The coordinates and the salt stay on mom's device in IndexedDB (INV-8). Only the commitment leaves it.

## 4. Byte layouts

`be(v)` is the value `v` as 32 big-endian bytes, left-padded with zeros.

| Value | Size | Layout |
|---|---|---|
| G1 point (`a`, `c`, `alpha`, each `ic[i]`) | 64 | `be(X) ‖ be(Y)` |
| G2 point (`b`, `beta`, `gamma`, `delta`) | 128 | `be(X.c1) ‖ be(X.c0) ‖ be(Y.c1) ‖ be(Y.c0)` |
| Public input | `U256` | the integer itself; big-endian when serialized |
| Commitment | 32 | `be(commitment)` |

From snarkjs JSON (decimal strings; a G2 coordinate is the pair `[c0, c1]`, so each pair is swapped; the third projective coordinate is dropped):

| Contract field | snarkjs source | Bytes |
|---|---|---|
| `Proof.a` | `pi_a` | `be(pi_a[0]) ‖ be(pi_a[1])` |
| `Proof.b` | `pi_b` | `be(pi_b[0][1]) ‖ be(pi_b[0][0]) ‖ be(pi_b[1][1]) ‖ be(pi_b[1][0])` |
| `Proof.c` | `pi_c` | `be(pi_c[0]) ‖ be(pi_c[1])` |
| `VerificationKey.alpha` | `vk_alpha_1` | G1 rule |
| `VerificationKey.beta`, `.gamma`, `.delta` | `vk_beta_2`, `vk_gamma_2`, `vk_delta_2` | G2 rule |
| `VerificationKey.ic` | `IC` (6 points) | G1 rule, same order |

`scripts/deploy-contracts` converts `vk.json` by these rules and passes the result to the `line` constructor.

Verification: `vk_x = ic[0] + Σ input[i] × ic[i + 1]` for `i = 0..=4`. The proof is valid when `e(−a, b) · e(alpha, beta) · e(vk_x, gamma) · e(c, delta) = 1`.

## 5. Rust API: `contracts/zone-check`

`lib.rs` is the only entry. The crate depends on soroban-sdk and on nothing in the repo. Both structs are `#[contracttype]`.

```rust
pub struct Proof { pub a: BytesN<64>, pub b: BytesN<128>, pub c: BytesN<64> }
pub struct VerificationKey {
    pub alpha: BytesN<64>, pub beta: BytesN<128>, pub gamma: BytesN<128>, pub delta: BytesN<128>,
    pub ic: Vec<BytesN<64>>,
}
pub const COS_TABLE: [u32; 91];
pub fn public_inputs(env: &Env, commitment: &BytesN<32>, lat_e6: i32, lon_e6: i32, radius_km: u32) -> Vec<U256>;
pub fn check(env: &Env, vk: &VerificationKey, commitment: &BytesN<32>, lat_e6: i32, lon_e6: i32, radius_km: u32, proof: &Proof) -> bool;
```

| Function | Contract |
|---|---|
| `public_inputs` | Returns the five inputs of §2, in that order. `lat_e6` and `lon_e6` are the epicentre from `Quake`. Pure. |
| `check` | **The entry point.** Builds the inputs with `public_inputs`, then verifies the proof against `vk` with the BN254 host functions (`g1_msm`, `g1_add`, `pairing_check`). Returns `true` only for a valid proof. `line.unlock` turns `false` into `BadProof`. |

Bytes that are not points on the curve make the host trap: the transaction fails without a contract error code. `vk.ic` must hold 6 points.

## 6. TypeScript API: `packages/zone-proof`

`src/index.ts` is the only entry. The package imports nothing from the repo. It runs in the browser and in Node tests.

```ts
export type Home = { latE6: number; lonE6: number; salt: bigint };
export type Epicentre = { latE6: number; lonE6: number };
export type Proof = { a: Uint8Array; b: Uint8Array; c: Uint8Array };
export type ProverFiles = { wasm: string | Uint8Array; zkey: string | Uint8Array };
export type ZoneProofErrorCode = "OUT_OF_ZONE" | "COMMITMENT_MISMATCH" | "PROVER_FAILED";
export declare class ZoneProofError extends Error { readonly code: ZoneProofErrorCode }

export function randomSalt(): bigint;
export function commitHome(home: Home): Uint8Array;
export function inZone(home: Home, epicentre: Epicentre, radiusKm: number): boolean;
export function proveZone(home: Home, publicInputs: readonly bigint[], files: ProverFiles): Promise<Proof>;
```

| Function | Contract |
|---|---|
| `randomSalt` | 31 bytes from `crypto.getRandomValues`, as a `bigint` (§3). |
| `commitHome` | The commitment of §3 as 32 bytes, ready for `line.set_home`. `latE6` and `lonE6` are plain microdegrees (`round(degrees × 1e6)`); the function adds the offsets. |
| `inZone` | The inequality of §1 with `cosK` and `radius` derived as in §2. This is the distance check on the device before any proof. `epicentre` uses the encoding of `Reading` (quake-registry.md §3). |
| `proveZone` | `publicInputs` are the five values from simulating `line.zone_inputs`. It rejects with `COMMITMENT_MISMATCH` if `publicInputs[0]` is not this home's commitment, and with `OUT_OF_ZONE` if the inequality fails; in both cases nothing is proved and nothing is sent (AC-06). Otherwise it runs snarkjs `groth16.fullProve` in a Web Worker (inline in Node) and returns the proof in the layout of §4. Any other failure is `PROVER_FAILED`. |

- `Proof` has byte lengths 64, 128, 64. It is the argument of `line.unlock`; wrap each field with `Buffer.from` for the `packages/chain` bindings.
- `ProverFiles` are URLs or bytes of `zone.wasm` and `zone.zkey`. The web serves the two files from `circuits/zone/build/` as static assets and passes their URLs.
- Target: a proof in under 10 s on a mid-range phone (AC-05).

## 7. Fallback without ZK

**Not applied.** The cut applied on 2026-12-20 (ADR-0005) checks no zone at all: `unlock` opens on the watcher quorum and the line's rule, with a zero commitment and a zero proof. This section stays the plan for a zone check without ZK.

This section applies only if a non-ZK zone check fallback is adopted. Sections 1, 3, 4 and 6 are then dropped together with `circuits/` and `packages/zone-proof`. **The `zone-check` entry point `check` keeps its signature, and the `line` interface in line.md does not change.**

The home becomes a public cell of a 0.5° × 0.5° grid.

| Quantity | Formula (integer math) |
|---|---|
| `row` | `min(359, (home_lat_e6 + 90_000_000) / 500_000)` |
| `col` | `min(719, (home_lon_e6 + 180_000_000) / 500_000)` |
| `cell` | `row × 720 + col`, in `0..=259_199` |
| Cell centre, offset microdegrees | `clat = row × 500_000 + 250_000`, `clon = col × 500_000 + 250_000` |
| Half-diagonal | `353_554` microdegrees: `250_000 × √2` rounded up, a bound that is exact at the equator |
| Check | `((lat0 − clat) × 1000)² + ((lon0 − clon) × cosK)² ≤ ((radius + 353_554) × 1000)²`, in `i128`, with `lat0`, `lon0`, `cosK`, `radius` as in §2 |

What each part does in the fallback:

| Part | Behaviour |
|---|---|
| `line.set_home(line_id, commitment)` | `commitment` holds `cell`: 28 zero bytes, then the cell as a big-endian `u32`. It is public. |
| `zone_check::check` | Same signature. `vk` and `proof` are ignored. Returns the result of the check above. A `commitment` that is not a cell (`cell > 259_199` or a non-zero byte among the first 28) gives `false`. |
| `zone_check::public_inputs` | Returns `[cell, lat0, lon0, cosK, radius]`. |
| `line.unlock` | Callers pass a `Proof` of zero bytes. An epicentre outside the zone still returns `BadProof`. All other errors are unchanged. |
| `line` constructor | Still takes `vk`. It is ignored; `ic` may be empty. |
| Web | Computes `cell` from the tapped home with the formulas above, runs the same check locally before sending (AC-06), then sends `unlock` with a zero proof. |

What is lost (SPEC §9): the home is hidden only to about 55 km, and there is no proof on Soroban. The exact coordinates still stay on the device. The UI and the README say that the cell is public.

## Decisions made here

1. `VerificationKey` layout as in §5; `ic` has 6 points.
2. `zone-check` exports `public_inputs` and `check`. `check` returns `bool`; `line` maps `false` to `BadProof`.
3. `Proof` and `VerificationKey` are defined in `zone-check` and reused by `line`, because `zone-check` may not depend on `line`.
4. The table index is `(abs(lat_e6) + 500_000) / 1_000_000`; table values are `round(cos(k°) × 1000)`.
5. The template declares its public inputs in the order of the `public [...]` list.
6. The salt is 31 random bytes.
7. Build file names: `zone.wasm`, `zone.zkey`, `vk.json`. The caller of `proveZone` supplies the first two, because a package may not import from `circuits/`.
8. TypeScript names and types as in §6. `proveZone` checks the commitment and the zone before it proves. Error codes `OUT_OF_ZONE`, `COMMITMENT_MISMATCH`, `PROVER_FAILED`.
9. Bytes that are not curve points trap instead of returning `BadProof`.
10. Fallback: the `line` interface is unchanged; the cell travels in the 32-byte `commitment`; the proof is zero bytes; the failure is still `BadProof`.
11. Fallback: the half-diagonal is the constant `353_554` at every latitude, so no square root is needed on-chain.
12. Fallback: the web computes the cell itself, since `packages/zone-proof` is dropped.

## Open questions

1. None found between SPEC and ARCHITECTURE for this interface.
