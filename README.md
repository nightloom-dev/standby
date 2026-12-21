# Standby

**Emergency liquidity for families split across borders — without locking money up in advance.**

![Standby live earthquake feed and demo family console](docs/assets/standby-feed.png)

- **Live testnet app:** https://standby-nu.vercel.app
- **Demo family line (#1):** https://standby-nu.vercel.app/line/1
- **Demo video (2:46):** https://youtu.be/dQj_2DV1MPE
- **Live telemetry:** [`/api/health`](https://standby-nu.vercel.app/api/health) (live Stellar testnet ledger, deployed contracts, settlement USDC balance) · [`/api/feed`](https://standby-nu.vercel.app/api/feed) (live USGS + EMSC earthquake feed & on-chain confirmation status)

## Criterion → Proof

| Judging Criterion | Proof & Verification |
| --- | --- |
| **Real-world remittance pain** | Philippines received **$41.6B** in remittances in 2025 (**8.5% of GDP**, [World Bank](https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=PH)), experienced **702 M5.0+ earthquakes** in 2016–2025 ([USGS count](https://earthquake.usgs.gov/fdsnws/event/1/count?starttime=2016-01-01&endtime=2026-01-01&minlatitude=4.5&maxlatitude=21.5&minlongitude=116&maxlongitude=127&minmagnitude=5)), yet post-disaster remittances peak at **month 4** ([Vismara et al., 2025](https://arxiv.org/abs/2512.16373)). |
| **Soroban smart contracts on Stellar** | Live [`line`](https://stellar.expert/explorer/testnet/contract/CCQBQHLFTE32QWRPZWHEH5HE6XWBUFLMQE3CP3R2DZAOP3YTSUNW2P7T) and [`quake-registry`](https://stellar.expert/explorer/testnet/contract/CBGNB4PN4WCGTMMUOZIJQ3FKHCOOCXKBJVMVNDSSDMF5TSX7ARXU6FOX) contracts in [`deployments/testnet.json`](deployments/testnet.json) with **10 verified testnet transactions** below. |
| **Atomic multi-payer SAC `transfer_from`** | One `line.spend` debits three siblings in EUR/CAD/GBP caps into settlement in a single tx: [live 3-payer spend (`1.8086311 USDC`)](https://stellar.expert/explorer/testnet/tx/ee84cf2ef6be927bf750c14f9dad6d0107e0d98815bd3a0765b69dd3d9f5abce) · [3-transfer SAC verification](https://stellar.expert/explorer/testnet/tx/982fc3a02b4e5d5a402be3bf1d0083b319dd762fde3c6724ce927e80722f3b33). |
| **Gaian QR payout integration** | HMAC v2 client ([`server/src/gaian`](server/src/gaian/index.ts)) + strict XDR verification before signing ([`server/src/payout/xdr.ts`](server/src/payout/xdr.ts)): [QR Ph settlement tx](https://stellar.expert/explorer/testnet/tx/1948e0184d1745aaef02c9ca53e7fd4934728363578385c2424e5b34ab81d6d5) · [completed sandbox order](https://stellar.expert/explorer/testnet/tx/4d8cc7c3480a3080476ea1ec29f3038fa4ce03aadbc8c82f602ea6e26dbb9193). |
| **Reflector on-chain FX oracle** | `line.join` and `line.preview` call `lastprice` inside Soroban on [`CCSSOHTB…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) to convert EUR, CAD, and GBP caps to USDC with a 15-minute freshness bound. |
| **Zero-XLM Passkey UX** | WebAuthn smart accounts (`smart-account-kit`, verifier [`CC7EKIHQ…OM3F`](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F)) sponsored via OpenZeppelin Channels: [passkey deploy tx](https://stellar.expert/explorer/testnet/tx/63d4732897a171fa41ee0b90c33fcf9d621259e1d4e290f919e6d31aabcc5b9a). Try it live via **"Try it as mom"** on [`/`](https://standby-nu.vercel.app). |
| **Engineering quality & tests** | 530+ TypeScript unit tests (`vitest`), Soroban Rust contract & TTL tests (`cargo test`), Playwright WebAuthn + axe accessibility suite (`e2e/`), dependency boundary rules (`dependency-cruiser`), and bundle secret scanning (`scripts/verify`). |

## Why Standby

Consider a typical migrant family: a mother living in the Philippines, with three adult children working in Madrid (EUR), Toronto (CAD), and London (GBP). When an earthquake hits near her home, the first 72 hours are when she needs cash immediately for medicine, water, and emergency repairs.

In practice, disaster remittances arrive late:

- The Philippines received **$41.6 billion** in personal remittances in 2025 — **8.5% of GDP** ([World Bank WDI](https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=PH)).
- Between 2016 and 2025, USGS recorded **702 earthquakes of magnitude 5.0+** in and around the Philippines — roughly **70 per year** ([USGS catalogue count](https://earthquake.usgs.gov/fdsnws/event/1/count?starttime=2016-01-01&endtime=2026-01-01&minlatitude=4.5&maxlatitude=21.5&minlongitude=116&maxlongitude=127&minmagnitude=5)).
- Yet after a natural disaster, additional remittances build slowly over up to nine months and **peak around the fourth month** ([Vismara et al., 2025](https://arxiv.org/abs/2512.16373)) — when emergency needs in the first days are least covered.

Keeping idle emergency cash pre-wired in a local account ties up each sibling's savings and loses purchasing power; coordinating transfers across time zones after a quake is slow and fragile.

**Standby turns emergency help into a standing permission, not a pre-funded transfer.** Each sibling keeps their USDC in their own wallet and approves a capped spending allowance in their own currency to a shared Soroban contract. If nothing happens, the money never moves. If a real earthquake confirmed by two independent seismic feeds unlocks the line, mom scans a local pharmacy's QR Ph and draws every sibling's proportional share in a single Stellar transaction.

## How It Works

1. **Recipient setup (`/mom`).** Mom creates a passkey smart account in one tap (no seed phrase, no XLM required) and pins her home on the map. Coordinates remain on her device in IndexedDB.
2. **Standing family allowances (`/family/new`, `/join/:id`).** Siblings abroad (demo family: Ana in Madrid in EUR, Luis in Toronto in CAD, Marta in London in GBP) join the `line` contract with a passkey and a spending cap in their local currency. Inside the contract, Reflector FX converts each cap to USDC and `join` sets a capped USDC SAC allowance.
3. **Dual-feed earthquake confirmation (`POST /api/watch/tick`).** A scheduled watcher reads USGS and EMSC earthquake feeds every five minutes. When both feeds report the same M4.5+ event within tolerance (Δt ≤ 60 s, |Δlat| and |Δlon| ≤ 1.0°, |Δmag| ≤ 0.5), each watcher attests to `quake-registry`; once both attestations agree, the quake is confirmed on-chain.
4. **Line unlock.** Mom's screen checks her local distance to confirmed earthquakes and submits `line.unlock`. The contract checks the quake against the line's rule (minimum magnitude, `since_ms`, maximum age) and opens the line for its configured window.
5. **Atomic multi-payer QR payment.** Mom scans or pastes a local merchant QR Ph string. The server requests a PHP quote from Gaian sandbox and previews the proportional split on-chain (`line.preview`). When she confirms with her passkey, one `line.spend` transaction pulls each sibling's share directly via USDC SAC `transfer_from` into the settlement account, which verifies and signs Gaian's payment XDR. If one sibling has less balance or allowance than their weight requires, the remaining siblings cover the shortfall up to their caps and the contract logs the difference in a fairness ledger.
6. **Automatic settlement and refunds.** On a terminal Gaian order status, `line.settle` either marks the spend paid or returns each sibling's exact share in one refund transaction and restores the line's remaining limit.
7. **Interactive walkthrough ("Try it as mom").** On the live site, click **Try it as mom** to create a passkey wallet on your own device, pin near a confirmed earthquake, connect three testnet demo siblings via `POST /api/demo/family`, and run `unlock` → quote → `spend` against real Stellar testnet contracts.

## Verified On-Chain Evidence (Stellar Testnet)

All public contract and account IDs are committed in [`deployments/testnet.json`](deployments/testnet.json).

### Deployed Contracts & Accounts

| Component | Testnet Address | Role |
| --- | --- | --- |
| `line` contract | [`CCQBQHLF…2P7T`](https://stellar.expert/explorer/testnet/contract/CCQBQHLFTE32QWRPZWHEH5HE6XWBUFLMQE3CP3R2DZAOP3YTSUNW2P7T) | Family lines, Reflector FX caps, proportional multi-payer `spend`, fairness ledger, `settle` / refund |
| `quake-registry` contract | [`CBGNB4PN…6FOX`](https://stellar.expert/explorer/testnet/contract/CBGNB4PN4WCGTMMUOZIJQ3FKHCOOCXKBJVMVNDSSDMF5TSX7ARXU6FOX) | Dual-watcher earthquake attestation and quorum confirmation (USGS + EMSC, threshold 2) |
| USDC SAC | [`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | `approve` during `join`; multi-payer `transfer_from` during `spend`; refunds during `settle` |
| Reflector FX oracle | [`CCSSOHTB…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) | On-chain `lastprice` conversion for EUR, CAD, and GBP payer caps |
| WebAuthn verifier | [`CC7EKIHQ…OM3F`](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) | Passkey smart-account signature verification (`smart-account-kit` / OpenZeppelin `stellar-accounts`) |
| Settlement account | [`GCQKMCCO…WQJU`](https://stellar.expert/explorer/testnet/account/GCQKMCCOLL5KZX2XOQQLD574XXGG6RMA77N4U4ECG2D42GBYWG6TWQJU) | Receives `spend` shares, signs verified Gaian XDR with memo, submits `line.settle` |
| USGS watcher | [`GB4CXBSK…FTUZ`](https://stellar.expert/explorer/testnet/account/GB4CXBSKOQ4M6KE6ITRWOBFXIG4P56QULO737OF3YCE6ZEZDTPJ4FTUZ) | Authorized `usgs` feed attester on `quake-registry` |
| EMSC watcher | [`GAFBBMOZ…VDDN`](https://stellar.expert/explorer/testnet/account/GAFBBMOZIS7MYWHNCY3BFLH2TEXVOTRICB4NB75TFBSBZAF63GQHVDDN) | Authorized `emsc` feed attester on `quake-registry` |

### Verified Testnet Transactions

| Flow / Check | Testnet Transaction | What It Proves |
| --- | --- | --- |
| Live 3-payer `spend` | [`ee84cf2e…abce`](https://stellar.expert/explorer/testnet/tx/ee84cf2ef6be927bf750c14f9dad6d0107e0d98815bd3a0765b69dd3d9f5abce) | Production demo run: draws `1.8086311 USDC` across 3 siblings in one atomic tx (3 SAC transfers) |
| Live Gaian QR Ph payment | [`1948e018…d6d5`](https://stellar.expert/explorer/testnet/tx/1948e0184d1745aaef02c9ca53e7fd4934728363578385c2424e5b34ab81d6d5) | Settlement pays Gaian's checked XDR with memo 10 s after the `spend` above |
| 3-transfer SAC verification | [`982fc3a0…3b33`](https://stellar.expert/explorer/testnet/tx/982fc3a02b4e5d5a402be3bf1d0083b319dd762fde3c6724ce927e80722f3b33) | One `spend` of 60 units emitting 3 SAC `transfer` events (`24 / 21 / 15`) + `spent` event |
| Payer 1 `join` + `approve` | [`942f017c…f8a9`](https://stellar.expert/explorer/testnet/tx/942f017c490fe3c74d1fc20156ecaf8fc1ba3d589c7b2594103396014cd2f8a9) | Payer joins line with EUR cap (Reflector FX) and nested SAC `approve` |
| Payer 2 `join` + `approve` | [`62d14371…e327`](https://stellar.expert/explorer/testnet/tx/62d14371cf9b7797923b1feaa6f12ff1bf9cf6f3a6d13ff646be51a9f64ce327) | Payer joins line with CAD cap (Reflector FX) and nested SAC `approve` |
| Payer 3 `join` + `approve` | [`e34e3f8f…0bfd`](https://stellar.expert/explorer/testnet/tx/e34e3f8fd8082429fb4919ef0a21e1cd2480e5f4f2a7a53966405db489750bfd) | Payer joins line with GBP cap (Reflector FX) and nested SAC `approve` |
| Passkey wallet deploy | [`63d47328…5b9a`](https://stellar.expert/explorer/testnet/tx/63d4732897a171fa41ee0b90c33fcf9d621259e1d4e290f919e6d31aabcc5b9a) | WebAuthn smart account [`CA7FC4AK…LONQ`](https://stellar.expert/explorer/testnet/contract/CA7FC4AK3SYECPJTE2IVEIK3IYHW2P4N5UTMCIBN6SKWUPKDSECZLONQ) deployed fee-free via OpenZeppelin Channels |
| Gaian order → `completed` | [`4d8cc7c3…9193`](https://stellar.expert/explorer/testnet/tx/4d8cc7c3480a3080476ea1ec29f3038fa4ce03aadbc8c82f602ea6e26dbb9193) | End-to-end Gaian sandbox payment (`verify` status 1 → `completed` in 13 s) |
| Gaian failed payout check | [`ee6113da…97ee`](https://stellar.expert/explorer/testnet/tx/ee6113da854a841a9e1af8cf4487017a812135ffc31fadc9438d98862a4f97ee) | Sandbox `x-sandbox-outcome: fail` probe proving settlement float must advance refunds |
| Contract-transfer check | [`70bff130…2d03`](https://stellar.expert/explorer/testnet/tx/70bff1304d6389db9de5308e973fd8ce727d06a5345ec65ea4e38fd38fbc2d03) | Confirms Gaian refuses memo-less Soroban transfers, validating the settlement-account hop |

## What Is Live On-Chain vs. Sandbox / Deferred

| Layer | Status | Details |
| --- | --- | --- |
| **Soroban `line` & `quake-registry`** | **Live on Stellar testnet** | Real deployed WASM contracts (`deployments/testnet.json`), real SAC `approve` / `transfer_from` / refunds, real TTL extensions. |
| **Reflector FX oracle** | **Live on Stellar testnet** | `line.join` and `line.preview` read live EUR, CAD, and GBP prices from Reflector (`CCSSOHTB…NV4W`) on-chain with 15-minute staleness checks. |
| **Passkey smart accounts & fee relay** | **Live on Stellar testnet** | Real WebAuthn passkeys via `smart-account-kit`, sponsored through OpenZeppelin Channels via allow-listed `POST /api/send`. |
| **USGS & EMSC seismic feeds** | **Live external APIs** | Real M4.5+ events fetched live from USGS and EMSC and attested every 5 minutes by `.github/workflows/watch.yml`. Both watcher keys are currently operated by our deployment, and EMSC occasionally republishes USGS (`auth: "NEIC"`). |
| **Interactive demo (`POST /api/demo/family`)** | **Live on Stellar testnet** | Seeds a real 7-day replay line on-chain funded by three testnet demo payer accounts (`limit = 15 USDC`). Historical quakes unlocked on replay lines are always marked **`REPLAY`** from on-chain timestamps (`quake.time_ms < line.created_ms`). |
| **Gaian merchant payouts** | **Sandbox** | Real HMAC v2 API calls and real testnet USDC transfers to Gaian's deposit address. Gaian sandbox pays no real merchant; QR Ph orders stay in `processing` (VietQR sandbox orders reach `completed`), and refunds after failed payouts are advanced from the settlement account's float. |
| **Zero-knowledge zone proof** | **Deferred ([ADR-0005](docs/architecture/adr/0005-zk-cut-quorum-only-unlock.md))** | `line.unlock` currently gates on watcher quorum and line rules while ignoring the `proof` argument. Home coordinates still never leave the device (`INV-8`), and distance is checked client-side before unlocking. |
| **Offline UI preview (`/preview/`)** | **Dev-only fixtures** | Stateful local fixtures for fast UI/Playwright testing; excluded from production builds and enforced by `dependency-cruiser` (`INV-7`). |

## Repository Layout

```text
contracts/
  line/               Soroban contract: lines, join (+SAC approve), unlock, preview, spend, settle
  quake-registry/     Soroban contract: USGS/EMSC watcher attestation and quorum confirmation
  share-split/        no_std library: proportional cap-aware splitting and shortfall redistribution
  zone-check/         no_std library: Proof and VerificationKey types (Groth16 verification planned)
packages/
  api/                Shared Zod schemas and TypeScript types for web <-> server HTTP API
  chain/              Generated TypeScript contract clients for line & quake-registry + error texts
server/               HTTP handler (handle(Request)) for RPC proxy, Channels relay, watchers,
                      feed, Gaian v2 HMAC client, payout orchestration, and demo-family seeder
api/[...route].ts     Vercel serverless catch-all entrypoint forwarding to server/
web/                  Vite + React frontend (Feed + MapLibre map, LineView, Mom, Join, NewLine)
  fixtures/           Stateful offline fixtures used by tests and dev-only /preview/ mode
e2e/                  Playwright tests with Chromium virtual WebAuthn authenticator and axe checks
scripts/              verify, invariants, scan-bundle.mjs, deploy-contracts, bindings, seed
deployments/          Public Stellar testnet contract and account IDs (testnet.json)
docs/                 Specifications, architecture map, ADRs, contract specs, and module docs
```

Key security boundaries enforced automatically by `scripts/verify`:
- Browser RPC traffic goes strictly through same-origin `POST /api/rpc` (read/simulate methods only; `sendTransaction` refused).
- Browser writes go strictly through `POST /api/send`, which verifies `Origin` and forwards only allow-listed `line` calls and smart-account deploys to OpenZeppelin Channels.
- Zero secrets in `web/dist` or `VITE_*` variables (`scripts/scan-bundle.mjs` + `scripts/invariants` + `gitleaks`).
- Settlement signing (`server/src/payout/xdr.ts`) verifies destination, asset, amount, memo, source, and network before signing Gaian's XDR unchanged.

## Local Development

### Prerequisites

- **Node.js 22.12+** and **npm**
- **Rust** (with `clippy`, `rustfmt`, and the `wasm32v1-none` target) and **Stellar CLI 30.0.1** if building or deploying Soroban contracts

### Install and Run

```bash
npm ci
cp .env.example .env
```

Fill in the testnet and sandbox variables in `.env` as needed (see [`.env.example`](.env.example) and [`docs/architecture/contracts/config.md`](docs/architecture/contracts/config.md)). Public contract IDs are loaded automatically from [`deployments/testnet.json`](deployments/testnet.json).

Start the API server and web app in separate terminals:

```bash
npm run dev -w server   # API server on http://127.0.0.1:8787
npm run dev -w web      # Vite dev server on http://localhost:5173 (proxies /api -> 8787)
```

To test the full UI offline without testnet keys or a running server, open `http://localhost:5173/preview/` while Vite is running.

### Environment Variables

All secrets live strictly in server environment variables (never `VITE_*`):

- **Chain & Relay:** `STELLAR_RPC_URL`, `CHANNELS_API_KEY`, `ALLOWED_ORIGIN`
- **Gaian Sandbox:** `GAIAN_API_KEY`, `GAIAN_API_SECRET`, `GAIAN_USER_ID`
- **Testnet Signing Keys:** `SETTLEMENT_SECRET`, `WATCHER_USGS_SECRET`, `WATCHER_EMSC_SECRET`, `TICK_TOKEN`
- **Demo & Deploy Scripts:** `DEMO_PAYER_SECRETS` (used by `scripts/seed` and `POST /api/demo/family`), `DEPLOY_SECRET` (local `scripts/deploy-contracts` only)

### Verification and Tests

```bash
scripts/verify              # Full suite: invariants, deps allowlist, tsc, vitest, depcruise,
                            # production build, bundle secret scan, gitleaks, cargo fmt/clippy/test,
                            # stellar contract build, cargo machete
scripts/verify --fast       # Quick local checks (skips production build & wasm build)
npm test                    # Unit tests (Vitest)
npm run test:e2e            # Local Playwright + axe e2e suite against fixture preview
cargo test --workspace      # Soroban contract and share-split unit tests
```

### Contract Deployment and Seeding

```bash
scripts/deploy-contracts    # Builds wasm, deploys quake-registry & line, updates deployments/testnet.json
scripts/bindings            # Regenerates TypeScript bindings in packages/chain
scripts/seed                # Funds demo payers & settlement float with testnet USDC via DEX
scripts/seed --recipient C… # Also creates a 7-day replay line for a recipient wallet
```

## Path to Production & Sustainability

Standby intentionally runs strictly on **Stellar testnet** and the **Gaian sandbox** today (enforced by CI invariant `INV-1`). Moving to production Stellar requires four concrete steps:

1. **Privacy & contract security.** Finish the Circom zone circuit + browser prover (`packages/zone-proof`) verified on-chain via Soroban BN254 Groth16 host functions in `zone-check`, then complete an external audit of `line` and `quake-registry`.
2. **Independent oracle quorum & settlement worker.** Move USGS/EMSC/PHIVOLCS watchers onto independent third-party operators (raising quorum threshold) and add a server-side settlement poller so `line.settle` finishes even if the recipient closes the browser tab after paying.
3. **Production fiat rails & FX.** Switch Gaian from sandbox to production merchant KYC/QR Ph rails, enable production Reflector PHP/FX feeds for on-chain rate guards, and fund a monitored settlement liquidity buffer.
4. **Initial pilot & revenue model.** Start with a closed pilot among families with relatives in the Philippines. **Business model:** free to set up and maintain for families; **0.5%** fee per completed emergency payout; later B2B/NGO mode where relief organizations pre-arrange parametric disaster cash pools for many recipients on the same `line` contract.

## Documentation

- [System Specification](docs/spec/SPEC.md) · [Acceptance Scenarios](docs/spec/ACCEPTANCE.md) · [Integration Verification Log](docs/spec/DAY1.md)
- [Architecture Map](docs/architecture/ARCHITECTURE.md) · [Invariants](docs/architecture/INVARIANTS.md)
- [Stellar & Soroban Summary](docs/stellar.md)
- [Contract & API Interfaces](docs/architecture/contracts/) · [Architecture Decision Records](docs/architecture/adr/)

## License

MIT — see [LICENSE](LICENSE).
