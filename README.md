# Standby

A standing emergency credit line on Stellar testnet for families living across countries.

Instead of locking money away in advance or scrambling to wire remittances after a disaster, siblings abroad grant a capped USDC spending allowance to a shared Soroban contract while keeping their funds in their own wallets. When a real M4.5+ earthquake hits near their mother's home and is confirmed on-chain by two independent seismic feeds (USGS and EMSC), the line unlocks for a fixed window and she can pay a local merchant QR in one atomic Stellar transaction. If no earthquake happens, the money never leaves the siblings' wallets.

**Live testnet demo:** https://standby-nu.vercel.app

**Demo video (2:46):** https://youtu.be/dQj_2DV1MPE

## How It Works

1. **Recipient setup (`/mom`).** Mom creates a passkey smart account in one tap (no seed phrase, no XLM needed) and pins her home on the map. Coordinates stay on her device in IndexedDB.
2. **Standing family allowances (`/family/new`, `/join/:id`).** Siblings abroad (in the demo family: Ana in Madrid in EUR, Luis in Toronto in CAD, Marta in London in GBP) join the `line` contract with a passkey and a spending cap in their local currency. Inside the contract, Reflector FX converts each cap to USDC and `join` sets a capped USDC SAC allowance.
3. **Dual-feed earthquake confirmation (`POST /api/watch/tick`).** A scheduled watcher reads USGS and EMSC earthquake feeds every five minutes. When both feeds report the same M4.5+ event within tolerance (time, location, magnitude), each watcher attests to `quake-registry`; once both attestations agree, the quake is marked confirmed on-chain.
4. **Line unlock.** Mom's screen checks her local distance to confirmed earthquakes and submits `line.unlock`. The contract verifies the quake against the line's rule (minimum magnitude, `since_ms`, maximum age) and opens the line for its configured window.
5. **Atomic multi-payer QR payment.** Mom scans or pastes a local merchant QR Ph string. The server fetches a PHP quote via Gaian sandbox and previews the proportional split on-chain (`line.preview`). When she confirms with her passkey, a single `line.spend` transaction pulls each sibling's share directly from their wallet via USDC SAC `transfer_from` into the settlement account, which then signs and pays the Gaian order. If one sibling has less balance or allowance than their weight requires, the remaining siblings cover the shortfall up to their caps and the contract records the difference in a fairness ledger.
6. **Automatic settlement and refunds.** Once Gaian reaches a terminal status, `line.settle` either marks the spend paid or returns every sibling's exact share in a single refund transaction and restores the line's remaining limit.
7. **Interactive walkthrough ("Try it as mom").** Visitors on the live demo can create a passkey wallet on their own device, pin near a recent confirmed quake, connect three testnet demo siblings via `POST /api/demo/family`, and run `unlock` -> quote -> `spend` on real Stellar testnet contracts.

## Stellar & Soroban Architecture

All on-chain components run on **Stellar testnet**; public addresses live in [deployments/testnet.json](deployments/testnet.json).

| Component | Testnet Address / Identifier | Role |
| --- | --- | --- |
| `line` contract | [`CCQBQHLF…2P7T`](https://stellar.expert/explorer/testnet/contract/CCQBQHLFTE32QWRPZWHEH5HE6XWBUFLMQE3CP3R2DZAOP3YTSUNW2P7T) | Family spending lines, Reflector FX caps, proportional multi-payer `spend`, fairness ledger, `settle` / refund |
| `quake-registry` contract | [`CBGNB4PN…6FOX`](https://stellar.expert/explorer/testnet/contract/CBGNB4PN4WCGTMMUOZIJQ3FKHCOOCXKBJVMVNDSSDMF5TSX7ARXU6FOX) | Dual-watcher earthquake attestation and quorum confirmation (USGS + EMSC, threshold 2) |
| USDC SAC | [`CBIELTK6…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | `approve` during `join`; multi-payer `transfer_from` during `spend`; refunds during `settle` |
| Reflector FX oracle | [`CCSSOHTB…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) | On-chain `lastprice` conversion for EUR, CAD, and GBP payer caps |
| WebAuthn verifier | [`CC7EKIHQ…OM3F`](https://stellar.expert/explorer/testnet/contract/CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F) | Passkey smart-account signature verification (`smart-account-kit` / OpenZeppelin `stellar-accounts`) |

Key protocol mechanisms:

- **Single-transaction multi-payer debit:** `line.spend` executes `transfer_from` for every participating sibling in one atomic invocation (verified testnet transactions: [3-payer spend drawing 1.8086311 USDC across 3 siblings](https://stellar.expert/explorer/testnet/tx/ee84cf2ef6be927bf750c14f9dad6d0107e0d98815bd3a0765b69dd3d9f5abce), [3-transfer SAC verification tx](https://stellar.expert/explorer/testnet/tx/982fc3a02b4e5d5a402be3bf1d0083b319dd762fde3c6724ce927e80722f3b33), and [settlement payment to Gaian](https://stellar.expert/explorer/testnet/tx/1948e0184d1745aaef02c9ca53e7fd4934728363578385c2424e5b34ab81d6d5)).
- **Fee-sponsored passkey wallets:** Users sign with device WebAuthn passkeys. The server validates allow-listed contract calls at `POST /api/send` and submits them via OpenZeppelin Channels so family members never hold XLM.
- **Strict browser/server boundary:** The browser talks exclusively to same-origin `/api/*` routes. `/api/rpc` proxies read/simulate JSON-RPC methods only, `/api/send` enforces a contract/method allow-list, and the settlement key signs Gaian payment XDRs only after verifying destination, asset, amount, memo, source, and network.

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

## Local Development

### Prerequisites

- **Node.js 22.12+** and **npm**
- **Rust** (with `clippy`, `rustfmt`, and the `wasm32v1-none` target) and **Stellar CLI 30.0.1** if building or deploying Soroban contracts

### Install and Run

```bash
npm ci
cp .env.example .env
```

Fill in the testnet and sandbox variables in `.env` as needed (see [.env.example](.env.example) and [docs/architecture/contracts/config.md](docs/architecture/contracts/config.md)). Public contract IDs are loaded automatically from [deployments/testnet.json](deployments/testnet.json).

Start the API server and web app in separate terminals:

```bash
npm run dev -w server   # API server on http://127.0.0.1:8787
npm run dev -w web      # Vite dev server on http://localhost:5173 (proxies /api -> 8787)
```

To explore and test the full UI offline without testnet keys or a running server, open `http://localhost:5173/preview/` while Vite is running. The fixture preview is excluded from production builds and enforced by dependency rules.

### Environment Variables

All secrets stay strictly on the server (never exposed via `VITE_*`):

- **Chain & Relay:** `STELLAR_RPC_URL`, `CHANNELS_API_KEY`, `ALLOWED_ORIGIN`
- **Gaian Sandbox:** `GAIAN_API_KEY`, `GAIAN_API_SECRET`, `GAIAN_USER_ID`
- **Signing Keys (testnet):** `SETTLEMENT_SECRET`, `WATCHER_USGS_SECRET`, `WATCHER_EMSC_SECRET`, `TICK_TOKEN`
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

## Current Limitations

- **Testnet and sandbox only.** All contracts, wallets, and Gaian payouts run against Stellar testnet and the Gaian sandbox environment.
- **Quorum-only unlock.** `line.unlock` currently checks the watcher quorum and line rules while ignoring the `proof` argument ([ADR-0005](docs/architecture/adr/0005-zk-cut-quorum-only-unlock.md)). Home coordinates still stay strictly on the user's device, with distance checked client-side before unlocking.
- **Watcher operators.** Both watchers are operated by the same deployment in the demo, and EMSC occasionally republishes USGS events (`auth: "NEIC"`), so the two feeds are not strictly independent in all cases.
- **Replay indicator.** Historical earthquakes replayed on a 7-day replay line are marked with a `REPLAY` badge derived from on-chain timestamps (`quake.time_ms < line.created_ms`).
- **Gaian sandbox settlement.** The settlement account holds USDC briefly while paying Gaian's order. In the Gaian sandbox, QR Ph orders remain in `processing` rather than completing to a real merchant; settlement currently depends on client polling of `GET /api/pay/:orderId`, and refunds after failed payouts are advanced from the settlement account's float because the sandbox retains USDC on failed payout tests.

## Roadmap

- **Zero-knowledge zone proof:** Circom circuit + browser prover (`packages/zone-proof`) verified on-chain via Soroban BN254 Groth16 host functions in `zone-check`, proving mom's home is inside the quake radius without revealing her coordinates.
- **Independent watchers:** Multi-operator watcher set and additional seismic data sources beyond USGS/EMSC.
- **Server-side settlement poller:** Background job that finishes `line.settle` even if the recipient closes the browser tab after paying.
- **Additional corridors and disaster triggers:** Expanding beyond the Philippines QR Ph corridor and supporting other parametric hazard feeds.
- **Multi-recipient relief pools:** Pre-arranged institutional/NGO emergency liquidity pools built on the same Soroban contract primitives.

## Documentation

- [System Specification](docs/spec/SPEC.md) and [Acceptance Scenarios](docs/spec/ACCEPTANCE.md)
- [Architecture Map](docs/architecture/ARCHITECTURE.md) and [Invariants](docs/architecture/INVARIANTS.md)
- [Stellar & Soroban Summary](docs/stellar.md)
- [Contract & API Interfaces](docs/architecture/contracts/) and [Architecture Decision Records](docs/architecture/adr/)

## License

MIT — see [LICENSE](LICENSE).
