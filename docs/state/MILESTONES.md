# Milestones

A milestone is a vertical slice that runs and can be shown. The current one has `status: active`.
Statuses: planned · active · demo · done. Times are UTC. `[process] gates = false` (hackathon): no human
gates; each milestone's demo goes to people as a `to:human` message. Replaces SPEC §5 and the gates of
`docs/TASKS.md` from 2026-12-19 13:30Z (work moved to Longhaul).

## M0: Skeleton, server, wallet — status: done

- Tasks: U1–U6 (merged to `main` by a81dd31).
- Demo: prod URL serves the skeleton; `/api/health` shows the live testnet ledger; Day-1 6a pass (DAY1.md).

## M1: Contracts on testnet — status: demo — due Sun 2026-12-20 08:00Z

- Cut: ZK zone not done by Sun 06:00Z → unlock by watcher quorum only (see "Cut plan").
- naezo: N1 (Cargo workspace, Rust verify steps run), N2 share-split, N3 quake-registry, N4 circuit +
  zone-check, N5 zone-proof, N6 line, N7 testnet deploy + `deployments/testnet.json` + `packages/chain`
  bindings + seed. Day-1 checks 3, 4, 5 recorded in DAY1.md.
- unwinned (parallel): U7 screens merged (on fixtures and the interface mocks); live watcher wiring
  ready to switch to the deployed registry.
- Demo criteria: `cargo test` green in CI (AC-02, 04–06, 09, 11 at U); contract ids in
  `deployments/testnet.json`; one `unlock` and one 3-payer `spend` visible on stellar.expert.
- How to run the demo: open the tx links in the N7 card (`scripts/bd show standby-3co.7`, comment of
  2026-12-20); `scripts/verify` green on main. Line `CBW4YZYJ…4CQL`, quake-registry `CBEB7RCJ…LI35`;
  quake us7000u7b4 attested by both watchers, line #1 unlocked, 10 USDC spent 5/3/2 by three payers.
  Those were the first contracts. Since standby-3co.25 (TTL fix, standby-02l) the ids in
  `deployments/testnet.json` are line `CCQBQHLF…2P7T` and quake-registry `CBGNB4PN…6FOX`: us7000u7b4
  re-attested, demo line #1 re-seeded; set_home then an SDK-built unlock one ledger later passed.
- Cut applied 2026-12-20 06:58Z: no ZK. N4 and N5 deferred; `unlock` is quorum-only and ignores the
  proof argument. New assumptions: the demo unlock is a replay (the quake is older than the line); a
  call simulated in the ledger right after a write to the same entry under-priced the TTL rent
  (standby-02l); fixed by extending to 31 days below a 30-day threshold. A one-ledger window per
  entry and day remains; a retry re-simulates.

## M2: Live end to end on prod — status: planned — due Sun 2026-12-20 16:00Z

- unwinned: live watchers on the deployed registry (cron tick), wallets and calls through `/api/send` from
  the production domain (Day-1 6b), U5 payout against the live line, U8 e2e AC-* on local and prod.
- naezo: integration help, user-facing texts for contract errors (part of N8).
- Demo criteria: AC-08 and AC-10 pass once on prod (AC-13); the replay flow AC-07 → AC-08 → AC-10 runs on
  the production URL.

## M3: Freeze and submission — status: planned — freeze Sun 2026-12-20 20:00Z

- unwinned: style (SPEC §12), receipts, AC-14 axe, README complete, U9 live run, video, form texts.
- naezo: N8 README section "How does it use Stellar"; his Stellar Passport profile in the team (else
  the team is disqualified).
- After 20:00Z only fixes for a broken demo; the form closes Mon 2026-12-21 02:59Z.

## Cut plan (SPEC §9, new times)

- **No ZK:** if N4/N5 (zone circuit, real proof verified, unlock on testnet) are not done by
  **Sun 2026-12-20 06:00Z**, cut the ZK zone: `unlock` is gated by the watcher quorum only (a confirmed
  quake that meets the rule opens the line, no home proof). `circuits/` and `packages/zone-proof` are
  dropped; README says so. naezo agreed that ZK can be cut.
- **One payer:** the 3-payer `spend` not green on testnet by Sun 05:00Z → `share-split` with n = 1.
- **USGS only:** EMSC matching not live by Sat 23:00Z → `threshold = 1`, README says single feed.
- **SEP-24 instead of Gaian:** no sandbox order `completed` by Sun 03:00Z → cash-out through
  `testanchor.stellar.org` (SPEC §9 item 4).
