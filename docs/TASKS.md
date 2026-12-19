# Standby: who builds what

Two owners, split 50/50 by effort. Where each file lives: [ARCHITECTURE.md](architecture/ARCHITECTURE.md); what the product must do: [SPEC.md](spec/SPEC.md). Estimates are hours of work (h), review included. Each owner changes only their own paths; a change in the other owner's area goes through a task and a PR approved by that owner.

| Owner | Areas | Paths | Estimate |
| --- | --- | --- | --- |
| `naezo` | contracts, ZK, chain operations | `contracts/`, `circuits/`, `packages/chain/`, `packages/zone-proof/`, `deployments/`, `scripts/deploy-contracts`, `scripts/bindings`, `scripts/seed` | ~28 h |
| `unwinned` | server, web, e2e, CI, submission | `server/`, `web/`, `api/`, `packages/api/`, `e2e/`, `scripts/verify`, `scripts/scan-bundle`, `.github/`, `README.md` | ~31 h of code + 3 h video and form texts |

Shared: root `package.json`, `Cargo.toml`, `docs/`. The interface files in `docs/architecture/contracts/` are written first and changed only by a PR both owners approve. Until a neighbour's module is ready, code against its interface file and a mock, never against a guess.

## Schedule

Work starts Sat 19.12 09:00 UTC, two days later than SPEC §5 assumed, so the dates here replace the dates in SPEC §5, §9 and §10. Times are UTC (Kyiv is UTC+2). A gate is passed when its demo runs on the production URL.

| Gate | When | naezo | unwinned | Demo |
| --- | --- | --- | --- | --- |
| G0 skeleton | Sat 19.12 13:00 | N1; Stellar Passport profile with GitHub, joined the team | U1, U2 | Prod URL shows the skeleton; `/api/health` shows the live testnet ledger; CI green |
| G1 core on mocks | Sat 19.12 23:00 | N2, N3, N4, N6 green in `cargo test`; Day-1 checks 3, 4, 5 recorded | U3, U4, U6, U7 on fixtures; Day-1 checks 1a–1c, 2, 6 recorded | Every screen clicks through on fixtures; one Gaian sandbox order `completed` |
| G2 live | Sun 20.12 09:00 | N5, N7: contracts on testnet, bindings, seeded demo family | U5, live watchers, wallets through `/api/send` | Pay and refund pass once on prod (AC-08, AC-10, AC-13) |
| Freeze | Sun 20.12 14:00 | N8; help with integration | U8, style, receipts, README | Full judge path on prod |
| Submit | Sun 20.12 20:00 | — | U9: live run, video, form texts | Submitted (the form closes Mon 21.12 02:59) |

Cuts (SPEC §9), new deadlines. The stretch "Try it as mom" is dropped from the start.

| Cut | Fires if | Then |
| --- | --- | --- |
| 3. USGS only | EMSC matching is not live by Sat 23:00 | `threshold = 1`, README says single feed |
| 4. SEP-24 instead of Gaian | no sandbox order `completed` by Sun 03:00 | cash-out through `testanchor.stellar.org` |
| 1. No ZK | no real proof verified in `cargo test` by Sat 23:00, or no verified `unlock` on testnet by Sun 05:00 | public 0.5° cell, integer check on-chain; `circuits/` and `zone-proof` dropped |
| 2. One payer | the three-payer `spend` is not green on testnet by Sun 05:00 | `share-split` with n = 1 |

## Needed from people before G0

- Owner: Gaian sandbox key pair (Client Admin portal), Channels testnet key, `VERCEL_TOKEN` secret. Values go only into `.env` and repo secrets.
- naezo: his own Stellar Passport builder profile with GitHub connected, and membership in the team. Without it the team is disqualified.
- Testnet keys (admin, settlement, two watchers, demo payers) are created by naezo on his machine (N7). Public ids go to `deployments/testnet.json`; secrets go to the server env through the owner.

## naezo

| # | Task | Depends on | h |
| --- | --- | --- | --- |
| N1 | Cargo workspace with the four crates building (`stellar contract build`); Rust steps for `scripts/verify`: fmt, clippy, test, contract build | — | 1 |
| N2 | `share-split`: split an amount by weights within each payer's room, cover a shortfall within caps, fairness ledger; unit tests (AC-09) | N1 | 2 |
| N3 | `quake-registry`: watcher set and threshold, `attest`, agreement check, `get`, `readings`, errors and events; tests (AC-02) | N1 | 3 |
| N4 | `circuits/zone` and `zone-check`: circuit, single-party setup, committed `vk.json`, Groth16 verify on BN254, public inputs built from storage; a real snarkjs proof verifies in `cargo test` (AC-05, AC-06, INV-10); Day-1 check 3 on testnet | N1 | 6 |
| N5 | `packages/zone-proof`: home → commitment, `fullProve` in a Web Worker, proof → contract bytes; Node test | N4 | 3 |
| N6 | `line`: `create_line`, `join` with SAC `approve`, `set_home`, `zone_inputs`, `unlock`, `preview`, `spend` with `transfer_from` per payer, `settle` and refund, caps through Reflector, errors and events; tests (AC-04 to AC-07, AC-09 to AC-11); Day-1 checks 4 and 5 | N2, N3, N4 | 8 |
| N7 | Testnet: keys, deploy of both contracts, `deployments/testnet.json`, `packages/chain` bindings, `scripts/deploy-contracts`, `scripts/seed` (friendbot, DEX XLM → USDC, demo payers and allowances) | N3, N6 | 4 |
| N8 | README section "How does it use Stellar"; user-facing texts for contract errors | N7 | 1 |

## unwinned

| # | Task | Depends on | h |
| --- | --- | --- | --- |
| U1 | Repo skeleton: npm workspaces, `scripts/verify` (tsc, vitest, dependency-cruiser, web build, bundle scan), `ci.yml`, `deploy.yml`, `.env.example`, `/api/health`, `/api/rpc` proxy with a method allow-list (INV-3, AC-12) | — | 3 |
| U2 | Interface files in `docs/architecture/contracts/` from the ARCHITECTURE outlines (naezo reviews `line.md`, `quake-registry.md`, `zone-proof.md`); `packages/api` zod schemas for every route | — | 2 |
| U3 | `server/quake`, `watch`, `feed`: USGS and EMSC JSON → `Reading`, matching, `attest`, `/api/watch/tick`, `watch.yml` cron, `/api/feed` (AC-01, AC-02) | U2; live part N7 | 4 |
| U4 | `server/gaian`: HMAC client, sandbox user with test KYC, `parseQr`, `quote`, `orders`, `verify`, status; Day-1 checks 1a–1c and 2 | U1, Gaian key | 3 |
| U5 | `server/payout`: quote → order → find the spend on-chain → settlement signs Gaian's XDR unchanged (INV-9) → `verify` → `settle` or refund (AC-08, AC-10) | U4, N7 | 4 |
| U6 | `server/relay` and `web/wallet`: `/api/send` → Channels with an allow-list, passkey smart accounts; Day-1 check 6 (AC-03) | U1, Channels key | 4 |
| U7 | Web screens: Feed with the map, LineView, Mom (home, unlock, scan, quote, confirm, receipt), Join, NewLine; receipts with stellar.expert links, REPLAY label; style per SPEC §12 | U2; live part N5, N7 | 8 |
| U8 | e2e: Playwright with a virtual WebAuthn authenticator, AC-* local and on prod, axe at three widths (AC-13, AC-14) | U5, U7 | 3 |
| U9 | README, live run on prod, video, form texts | freeze | 3 |

## Rules

- PRs only, CI green before merge; the owner of the touched paths approves.
- English everywhere: code, comments, docs, UI, commits, PR titles.
- No keys, seeds or `.env` values in the repo, in PR text or in logs. Testnet only (INV-1).
- A file with no place in ARCHITECTURE.md changes the map first, in the same PR.
