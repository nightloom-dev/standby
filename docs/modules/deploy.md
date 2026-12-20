# deploy

**Purpose.** Put the contracts on Stellar testnet and publish their public ids; prepare demo accounts and a demo line. Owner: naezo (see `OWNERS`). Paths: `scripts/deploy-contracts`, `scripts/bindings`, `scripts/seed`, `deployments/`. `scripts/` is a protected path: only lead branches (`lead/…`) change these files. Contracts: `docs/architecture/contracts/config.md` (§1 the file, §2 the env). Related ADR: ADR-0002, ADR-0004 (`DEPLOY_SECRET`).

**Output.** `deployments/testnet.json`, shape `Deployment` of config.md §1: `line`, `quakeRegistry`, `usdcSac`, `reflectorFx`, `settlement`, `watchers{usgs, emsc}`, `smartAccount{accountWasmHash, webauthnVerifier}`. Public ids only (INV-2). The web bundles it; the server and `e2e/` read it.

**Scripts.**

| Script | What it does | Reads |
| --- | --- | --- |
| `scripts/deploy-contracts` | `stellar contract build`, deploys a fresh `quake-registry` (watchers + `THRESHOLD`, default 2; `THRESHOLD=1` = SPEC §9 cut 3, USGS only) and a fresh `line` (admin, USDC SAC, registry, Reflector FX, settlement, vk), rewrites `deployments/testnet.json`. Each run means new ids; rerun `scripts/seed` after it. | `.env`: `DEPLOY_SECRET` (signs, becomes `admin`), the public keys of `SETTLEMENT_SECRET`, `WATCHER_USGS_SECRET`, `WATCHER_EMSC_SECRET`; `circuits/zone/build/vk.json` if present, else a zero key (ZK cut) |
| `scripts/bindings` | Builds the wasm and regenerates `packages/chain/src/line.ts` and `quake_registry.ts` (module chain), then imports them with type stripping as a smoke test. Needed after a contract interface change, not after a new deploy. | built wasm |
| `scripts/seed` | Idempotent top-up: USDC trustline and test USDC bought on the DEX (XLM → USDC) for the three demo payers (30 each) and a settlement float (25). `--recipient <G…\|C…>` also creates a replay line for that recipient (rule = NewLine defaults, `since` = now − 7 days) and joins the three payers (weights 5000/3000/2000, caps in EUR, CAD, GBP). Prints tx links. | `.env`: `DEMO_PAYER_SECRETS` (exactly three), `SETTLEMENT_SECRET`, `STELLAR_RPC_URL`; `deployments/testnet.json` |

**Depends on.** Stellar CLI 30.0.1, Node 22 with `@stellar/stellar-sdk` from the workspace. Accounts must exist and hold testnet XLM beforehand (no friendbot call in the scripts).

**Rules.** Secrets come only from the untracked `.env`; the scripts never print them or pass them on a command line (`STELLAR_ACCOUNT` env, `Keypair.fromSecret` in-process). Fixed ids (USDC SAC, Reflector FX, smart-account values) are written in `scripts/deploy-contracts` and must equal config.md §1. Testnet only (INV-1).
