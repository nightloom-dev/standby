# BRIEF: standby

Summary of `SPEC.md` for agents: read this first, then only the SPEC sections that `INDEX.md` points to.
SPEC and `docs/TASKS.md` are human-owned; when they disagree on dates, TASKS and `docs/state/MILESTONES.md` win.

## Product (SPEC §1, §3.3)

Standby is a standing permission, not a transfer. Siblings abroad (Ana in Madrid, EUR; Luis in Toronto, CAD;
Marta in London, GBP) each approve a cap in their own currency to a `line` contract. When a real earthquake
near their mother's home in the Philippines is confirmed on-chain by two feeds (USGS + EMSC), mom proves
"home within the radius" with a zero-knowledge proof (her coordinates never leave her phone), the line opens,
and she pays a pharmacy QR Ph through Gaian: one `spend` tx pulls each sibling's share by SAC
`transfer_from` into a settlement account, which pays Gaian's order. A failed payout is refunded to each
sibling in one `settle` tx. If nothing happens, the money never leaves their wallets.
Stellar **testnet** only. Mom has a passkey smart account, no seed phrase and no XLM.

## Deadlines and submission (SPEC §6, docs/TASKS.md)

- Hackathon: Build Your Bridge (Stellar × Rise In), track Payments & Remittances.
- Own deadline **Sun 2026-12-20 20:00Z**; the form closes **Mon 2026-12-21 02:59Z**.
- Submit: public repo, README (what it does, how it uses Stellar, run locally, live URL, video, the five
  Trustless Work questions, honest notes, roadmap), `.env.example`, MIT `LICENSE`, 2–4 min video.
- **Disqualifying:** a team member without his own Stellar Passport builder profile with GitHub connected,
  in the team. naezo must have it before submission.

## Core (SPEC §2, §3, ARCHITECTURE.md)

- **Contracts (naezo, Rust, soroban-sdk 30):** `quake-registry` (watchers attest readings, confirm when
  USGS and EMSC agree), `line` (create, join with SAC approve, set_home, unlock with a Groth16 BN254 proof,
  preview, spend, settle/refund, caps through Reflector FX `lastprice`), libs `share-split`, `zone-check`.
  Interfaces: `docs/architecture/contracts/{line,quake-registry,zone-proof,config}.md`.
- **ZK (naezo):** `circuits/zone` (circom, Poseidon commitment + radius check), `packages/zone-proof`
  (browser prover, snarkjs 0.7.6 in a Web Worker).
- **Chain ops (naezo):** testnet deploy, `deployments/testnet.json` (public ids only), `packages/chain`
  bindings, seed of the demo family.
- **Server (unwinned, done in main):** one `handle(Request)` behind a Vercel function: `/api/health`,
  `/api/rpc` proxy (read/simulate only), `/api/send` relay to OpenZeppelin Channels, watchers and
  `/api/watch/tick`, `/api/feed`, Gaian v2 HMAC client, `/api/pay/*` payout with settle/refund.
  Interface: `docs/architecture/contracts/server-api.md`, zod schemas in `packages/api`.
- **Web (unwinned):** `/` feed + map, `/line/:id`, `/mom`, `/join/:lineId`, `/family/new`; receipts with
  stellar.expert links; REPLAY label when `quake.time_ms < line.created_ms`; style SPEC §12.
- **Hosting:** Vercel Hobby, deploy from green `main` (`.github/workflows/deploy.yml`), watcher cron
  every 5 min (`watch.yml`). Dev ports 5173 (web) and 8787 (server), never 3000.

## Acceptance and invariants

AC-01..AC-14 in `ACCEPTANCE.md` (SPEC §4). Invariants with checks in `docs/architecture/INVARIANTS.md`
(SPEC §8 ids kept). Key ones: testnet only, no secrets in repo or bundle, RPC only through the proxy,
fixtures only in tests, the settlement key signs only a checked Gaian XDR, the contract builds the proof's
public inputs from its own storage.

## Out of scope (SPEC §11)

k-of-n manual unlock, on-chain PHP rate guard, a third watcher, background proving, NGO mode, per-line
allowances, paper card, multi-party trusted setup, antimeridian, push/SMS, the other network.
The stretch "Try it as mom" (SPEC §3.2 item 5) is dropped from the start (TASKS).

## Status on 2026-12-19 13:30Z

- unwinned: U1–U6 merged (skeleton, API schemas, quake/watch/feed, Gaian client, payout, relay and
  passkey wallet; Day-1 6a pass); U7 screens on branch `unwinned/u7-web-shell`, in review.
  Open: U8 e2e, U9 README/video/form.
- naezo: N1–N8 not started; without contracts on testnet (N7) no live pay or unlock.
- Day-1 (`DAY1.md`): 7 feed matching pass, 6a passkey wallet pass; 1a Gaian sandbox blocked
  (users endpoint 502/503 for hours); 3, 4, 5 (naezo) open.

## Open questions

- Gaian sandbox users: if no order `completed` by Sun 03:00Z → cut 4 (SEP-24 on testanchor).
- QR Ph in the sandbox (1b) is unverified; fallback Peru (Yape), then Vietnam with a labelled replay.
- ZK on testnet: if not done by Sun 06:00Z → cut 1 (no ZK), see `MILESTONES.md`.
