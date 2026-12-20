# Standby: architecture map

Read this before opening code. Every file lives where this map says. If a new file has no place here, change the map first, in the same PR. In the repo this file is `docs/architecture/ARCHITECTURE.md`; the spec is `docs/spec/SPEC.md`.
Owner **A** = contract + ZK, owner **B** = server + web, whoever they turn out to be. **RS** = Rust/Soroban, **TS** = TypeScript.

## Repo

```
contracts/                     RS A  Cargo workspace, soroban-sdk 30.0.0
  quake-registry/              RS A  contract: watcher set + threshold; attest feed readings; confirm when feeds agree
  line/                        RS A  contract: create, join (+SAC approve), set_home, unlock, preview, spend, settle
  share-split/                 RS A  no_std lib, pure: split an amount by weights within each payer's room; fairness ledger
  zone-check/                  RS A  lib: public inputs from storage (commitment, epicentre, cos table, radius) + Groth16 BN254 verify
                                     (ZK cut: only the `Proof` and `VerificationKey` types exist)
circuits/zone/                 circom A  Poseidon(lat,lon,salt) == C and the radius check; build/ (wasm, zkey, vk.json) committed
                                     (ZK cut: not in the repo, N4 deferred)
packages/
  chain/                       TS A  generated bindings for line + quake-registry (`stellar contract bindings typescript`,
                                     made erasable by scripts/bindings) + src/sdk.ts, their shared SDK imports; no contract ids
  zone-proof/                  TS A  browser prover: home → commitment, snarkjs fullProve in a Web Worker, proof → contract bytes
                                     (ZK cut: not in the repo, N5 deferred)
  api/                         TS B  HTTP API web ⇄ server: zod schemas and types
server/                        TS B  one entry src/index.ts: handle(Request) → Response; also routes /api/health
  dev.ts                             local runner: serves handle() on 127.0.0.1:8787 behind the Vite proxy
  src/quake/                   TS B  pure: USGS/EMSC JSON → Reading, match two readings, fixed-point encoding
  src/watch/                   TS B  watchers: fetch USGS and EMSC, match, attest to quake-registry (tick)
  src/feed/                    TS B  GET /api/feed: merged feed + on-chain status
  src/gaian/                   TS B  Gaian v2 HMAC client (sandbox): parseQr, quote, orders, verify, status, rates, limits
  src/payout/                  TS B  /api/pay/*: order → check spend → settlement pays Gaian XDR → verify → settle or refund
  src/rpc-proxy/               TS B  POST /api/rpc: JSON-RPC to testnet RPC, read/simulate methods only
  src/relay/                   TS B  POST /api/send: allow-listed passkey txs → OpenZeppelin Channels (testnet)
  src/demo/                    TS B  POST /api/demo/family (stretch): server-signed demo payers join a judge's replay line
api/[...route].ts              TS B  Vercel function: calls server handle(), nothing else
web/                           TS B  Vite + React
  src/ports.ts                       the seam: every server, chain, wallet, prover and device call, in React context
  src/screens/                       Feed, LineView, Mom, Join, NewLine
  src/wallet/                        smart-account-kit: create/connect, signAndSubmit via /api/send
  src/map/                           MapLibre + OpenFreeMap dark: quakes, mom's zone (mom's screen only, zone-level zoom), replay picker
  src/scan/                          QR input: BarcodeDetector camera, paste fallback
  src/receipts/                      tx receipts, stellar.expert links, REPLAY label
  src/http/                          the server half of the ports: fetch /api/*, parse with packages/api, errors → PortError
  src/amounts/                       BigInt fixed point: stroops, caps, Reflector prices, fiat at a Gaian rate
  src/router/                        History API routes, the query string as screen state
  src/ui/                            tokens, base styles, controls, cards, trace, dialog, toasts
  fixtures/                          stateful fake chain, Gaian sandbox, prover, wallet, home store: tests and the preview only
  preview.html                       dev-only entry at /preview/*: the app on fixtures, never in the build
scripts/                       A+B   verify, seed (USDC trustlines, DEX XLM→USDC for demo payers + settlement float, replay line),
                                     deploy-contracts (fresh deploy → deployments/testnet.json), bindings, scan-bundle
                                     invariants (grep checks of SPEC §8); Longhaul: hydrate, land, dispatch, bd, lhlib.py
.longhaul/, AGENTS.md, OWNERS        Longhaul: roles, verify steps (verify.toml), agent rules, module owners
e2e/                           B     Playwright AC-* (local and prod), virtual WebAuthn authenticator
deployments/testnet.json       A     public ids only (see contracts/config.md)
docs/                          A+B   spec/, architecture/ (this map + contracts/), modules/<module>.md
```

## Dependency rules

```
web ─────────► packages/api, packages/chain, packages/zone-proof
server ──────► packages/api, packages/chain
  watch, feed ► quake          payout ► gaian          (adapters → pure core)
  feed ► watch                 (the feed loader and the chain port live in watch)
contracts/line ► share-split, zone-check, + client traits for quake-registry, Reflector, SAC
  (dev-dependency only: the quake-registry crate, so one test unlocks against the real contract)
packages/*, share-split, zone-check, quake-registry ► nothing in the repo
```

- **Arrows point one way.** The pure core sits in the centre: `share-split`, `zone-check`, `server/src/quake`. Adapters (watchers, Gaian, RPC, relay, wallet, map, scan) and UI (screens, receipts) are at the edges. Nothing imports `web/`. `server/` and `web/` meet only through `packages/*`.
- **One entry per module:** `src/index.ts`, or `lib.rs` for crates. Other modules import only that entry. Each module's API is in `docs/modules/<module>.md`.
- **No `utils/`, `helpers/`, `common/` or `shared/`.** Code that two modules need belongs to the module that owns the idea, or to a `packages/*` contract. No file longer than ~300 lines.
- **Secrets live only in server env.** The web bundle gets public ids from `deployments/testnet.json` and has no `VITE_*` secrets. Fixtures live in `**/fixtures/`, imported by tests and the web's dev-only preview entry only.
- **Checked by machine:** dependency-cruiser rules (the TS arrows, no-fixtures-in-prod), external crates and npm packages against `deps.allow`, doc-size and secret scans, all in `scripts/verify` (CI runs the same script). The arrows between Rust crates (path dependencies) and the ~300-line file limit are checked by review only.

## Runtime

```
GitHub cron */5 ─► POST /api/watch/tick ─► watch ─┬─ USGS 4.5_week.geojson
                                                  ├─ EMSC fdsnws/event/1/query
                                                  └─ attest() ─► quake-registry ◄─ reads ─ line.unlock
browser ── /api/rpc ──► Stellar testnet RPC (read, simulate)        line.preview/spend ─► Reflector FX lastprice
browser ── wallet.signAndSubmit ─► /api/send ─► OZ Channels ─► testnet    (create wallet, join, set_home, unlock, spend)
browser ── /api/pay/* ─► payout ─► Gaian sandbox (quote, orders, verify, status)
                            └─► settlement G… signs Gaian XDR ─► testnet ─► Gaian deposit address
                            └─► line.settle(paid | refund) ─► USDC SAC
line.spend ─► USDC SAC transfer_from × n (payers ─► settlement), one tx
```

## Flows

- **Confirm:** cron → tick → USGS reading `attest` → EMSC watcher finds the match for each pending USGS id → `attest` → the registry checks agreement and emits `confirmed`.
- **Join:** Join screen simulates Reflector `lastprice` for the live preview → `line.join` (nested `usdc.approve`) signed with the passkey → `/api/send`.
- **Unlock:** Mom screen polls `/api/feed` for confirmed quakes → distance check on the device → simulate `line.zone_inputs` → `zone-proof` proves → `line.unlock` via `/api/send`.
  ZK cut (SPEC §9 cut 1, applied 2026-12-20 06:58Z, MILESTONES M1): `unlock` is gated by the watcher quorum and the line's rule only. It still needs `set_home`, ignores the proof argument and never reads `Vk`; deploy stores a zero key; `zone_inputs` returns `[]`. The contract docs (line.md §3, zone-proof.md §7) do not say this yet.
- **Pay:**
  1. `/api/pay/quote`: Gaian `parseQr` + `quote`, and a simulation of `line.preview`.
  2. `/api/pay/order`: Gaian `orders`.
  3. The passkey signs `line.spend(order_ref)`.
  4. `/api/pay/send`: check the spend event and the XDR, the settlement account signs and submits, then `verify`.
  5. Poll `GET /api/pay/:orderId`. On a terminal Gaian status the server calls `line.settle`.

## Interfaces (written first, in `docs/architecture/contracts/`)

| File | Between | Outline |
|---|---|---|
| `line.md` | web, server ⇄ line contract (RS) | `__constructor(admin, usdc, registry, fx, settlement, vk)` · `create_line(owner, recipient, rule: Rule, limit: i128) -> u32` · `join(line_id, payer, weight_bps: u32, cap: Cap{currency: Symbol, amount: i128}, allowance: i128, live_until_ledger: u32)` (payer auth, calls `usdc.approve(payer, this, …)`) · `set_home(line_id, commitment: BytesN<32>)` (recipient auth) · `zone_inputs(line_id, quake_id: String) -> Vec<U256>` · `unlock(line_id, quake_id, proof: Proof{a: BytesN<64>, b: BytesN<128>, c: BytesN<64>})` (no auth) · `preview(line_id, amount) -> Vec<Share>` · `spend(line_id, amount, order_ref: String) -> u32` (recipient auth; `transfer_from` each payer → settlement; a repeated `order_ref` traps, at most 8 payers a line: ADR-0004) · `settle(spend_id, paid: bool)` (settlement auth; `false` = refund each share) · views `line`, `spend_of`, `ledger`. `Rule{min_mag_x10, radius_km, open_secs, since_ms, max_age_secs}`. USDC has 7 decimals. Caps: `cap × lastprice(Other(currency)) / 10^14`, stale after 900 s; USD skips the oracle. Errors: `NotFound, NoHome, NotConfirmed, BelowMagnitude, BeforeSince, TooOld, BadProof, LineClosed, OverLimit, InsufficientLine, StaleRate, UnknownCurrency, AlreadySettled`. Events: `line_created, joined, home_set, unlocked{quake_id, open_until, replay}, spent{spend_id, shares, order_ref}, settled{paid}` |
| `quake-registry.md` | server/watch ⇄ registry ⇄ line (RS) | `Reading{quake_id: String (USGS id = key), feed: Symbol usgs\|emsc, source_id: String, author: Symbol, time_ms: u64, lat_e6: i32, lon_e6: i32, depth_m: u32, mag_x10: u32}` · `__constructor(admin, watchers: Map<Address, Symbol>, threshold: u32)` · `attest(watcher, reading)` (watcher auth; feed must be the watcher's own; the USGS reading is canonical, EMSC attests only to existing ids) · `get(quake_id) -> Option<Quake>` (confirmed only) · `readings(quake_id) -> Vec<Reading>`. Agreement: Δt ≤ 60 000 ms, \|Δlat_e6\| and \|Δlon_e6\| ≤ 1 000 000, \|Δmag_x10\| ≤ 5. Encoding: `round(deg × 1e6)`, `round(mag × 10)`, ms since epoch. Errors `UnknownWatcher, WrongFeed, NoPrimary, Disagree`. Events `attested{feed, source_id}`, `confirmed{Quake}` |
| `zone-proof.md` | circuits + zone-proof (TS) ⇄ zone-check (RS) | Circuit `component main {public [commitment, lat0, lon0, cosK, radius]}`. Private inputs `lat, lon` (microdegrees + 90e6 / + 180e6, `Num2Bits(32)`) and `salt` (< field). Constraint `Poseidon(3)(lat, lon, salt) === commitment`, then `(dLat·1000)² + (dLon·cosK)² ≤ (radius·1000)²` with `LessEqThan(128)`. The contract computes every public input: `cosK = COS_TABLE[round(\|lat0°\|)]` (cos × 1000), `radius = radius_km × 8983` µdeg. Bytes: G1 `be(X)‖be(Y)`; G2 `be(X.c1)‖be(X.c0)‖be(Y.c1)‖be(Y.c0)` (snarkjs pairs swapped); inputs U256 big-endian; commitment `BytesN<32>`. Off-chain commitment via `poseidon-lite` `poseidon3`, kept equal to the circuit by a test. Single-party phase-2 setup on a public Hermez ptau. No antimeridian wrap |
| `server-api.md` | web ⇄ server (`packages/api`) | `GET /api/health` · `POST /api/rpc` (read/simulate methods only) · `POST /api/send` (Channels body `{func, auth}` or `{xdr}`, Origin check, allow-list: line `create_line, join, set_home, unlock, spend` + smart-account deploy) · `GET /api/feed?days=7` → quakes with `feeds{usgs, emsc?}` and `onchain{confirmed, txHash}` · `POST /api/watch/tick` (Bearer `TICK_TOKEN`) · `GET /api/rate?country=PH` · `POST /api/pay/quote {lineId, qrString, fiatAmount}` → Gaian quote fields + `shares` · `POST /api/pay/order {quoteId, simulate?: "fail"}` · `POST /api/pay/send {orderId, spendTxHash}` → `{paymentTxHash, verify}` · `GET /api/pay/:orderId` → `{status, statusLabel, outcome: pending\|paid\|refunded, settleTxHash}` · `POST /api/demo/family` (stretch). Errors `{error: {code, message}}`; codes mirror contract errors and Gaian `QR_INVALID, USER_NOT_ELIGIBLE, CONFLICT` |
| `config.md` | scripts ⇄ web, server | `deployments/testnet.json`: `line, quakeRegistry, usdcSac (CBIELTK6…DAMA), reflectorFx (CCSSOHTB…NV4W), settlement, watchers{usgs, emsc}, smartAccount{accountWasmHash, webauthnVerifier}`, public only. Server env (`.env.example`): `STELLAR_RPC_URL, GAIAN_API_KEY, GAIAN_API_SECRET, GAIAN_USER_ID, SETTLEMENT_SECRET, WATCHER_USGS_SECRET, WATCHER_EMSC_SECRET, CHANNELS_API_KEY, TICK_TOKEN, ALLOWED_ORIGIN, DEMO_PAYER_SECRETS` (stretch); `DEPLOY_SECRET` for `scripts/deploy-contracts` only, never the server (ADR-0004) |

## Stack

- **Rust:** soroban-sdk 30.0.0 (BN254 needs no feature; `testutils` for tests), Stellar CLI 30.0.1 (`stellar contract build/deploy/bindings typescript`).
- **ZK:** circom 2.2.3, circomlib 2.0.5, snarkjs 0.7.6 pinned.
- **TypeScript:** Node 22 (smart-account-kit needs ≥ 22.12), npm workspaces.
- **Web:** Vite 8 + React 19, `@stellar/stellar-sdk` 17.5.0, `smart-account-kit` 0.11.1, `maplibre-gl` 6.22, `geist`, `lucide-react`.
- **Server:** zod 4; HMAC with `node:crypto`; the Channels relay via fetch (or `@openzeppelin/relayer-plugin-channels` 0.21.1).
- **Tests:** vitest 5, Playwright 1.66 (Chromium), axe.
- **Hosting:** Vercel Hobby (static `web/dist` + `api/[...route].ts`). Dev: web on 5173, server runner on 8787, never port 3000.
- **CI (GitHub Actions):** `verify.yml` (`scripts/verify` on every branch push), `deploy.yml` (green main → `vercel deploy --prod`), `watch.yml` (cron */5 → tick), `live.yml` (manual AC-13 on prod).
