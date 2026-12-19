# Standby: build spec

Status: draft of 2026-12-17; the owner gave the go on 2026-12-19. Changes to this file need both owners to agree.
Schedule: work started Sat 2026-12-19, so the dates in §5, §9 and §10 are replaced by the gates and cut deadlines in `docs/TASKS.md`. Owner A is `naezo`, owner B is `unwinned`.
Hackathon: Build Your Bridge (Stellar × Rise In), track Payments & Remittances.
Submission closes **Mon 2026-12-21 02:59 UTC**. Our own deadline: **Sun 2026-12-20 20:00 UTC**.
Code map: `docs/architecture/ARCHITECTURE.md`. Labels: **[verified]** = read in docs or called live on 17.12; **[unverified]** = not checked yet, usually a Day-1 check.

## 1. Goal, user and judge view

**Goal.** Siblings abroad keep a standing permission, not a transfer. If a real earthquake hits near their mother's home, she can spend up to an agreed amount at once, drawn from all of their wallets in one Stellar transaction, at a local merchant QR. If nothing happens, the money never leaves their wallets.

**User.** Migrants whose parents live in earthquake zones; the demo corridor is the Philippines. Mom has no seed phrase and no XLM, only a passkey on her phone. Each sibling sets a cap in their own currency.

**What the judge sees.** A live map of real earthquakes confirmed on-chain by two independent feeds. A real event near mom's home opens her line with a zero-knowledge proof that never reveals where she lives. She pays a pharmacy QR through Gaian, three siblings on three continents are debited in one transaction on stellar.expert, and a failed payout refunds them.

## 2. Decisions this spec fixes

| Topic | Decision | Why |
|---|---|---|
| Network | Stellar **testnet** only (protocol 30 [verified via RPC]) | Rules allow it; Gaian sandbox settles on testnet [verified] |
| Corridor | **Philippines**: QR Ph payout, PHP | Strongest remittance and disaster story among Gaian's 8 markets (VN, PH, BR, AR, PE, TH, ID, CO [verified]). 13 USGS M4.5+ events in the PH box in the last 30 days, and all 13 matched in EMSC within 6 s, 29 km and 0.3 magnitude [verified 17.12]. Gaian Parse QR returns full beneficiary details for PH even without an identity [verified] |
| Reflector use | **Payer caps in the payer's own currency**: EUR (Ana, Madrid), CAD (Luis, Toronto) and GBP (Marta, London) are converted to USDC **inside the contract** by `lastprice(Asset::Other(sym))` on the testnet FX oracle `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` | Reflector testnet FX lists only EUR, GBP, CHF, CAD, MXN, ARS, BRL, THB and XAU (14 decimals, 300 s resolution, all fresh at 18:05 UTC [verified by simulation]). PHP is mainnet-only, so an on-chain PHP rate guard is impossible on testnet, and reading mainnet breaks "testnet only". The AR, BR and TH corridors do have testnet FX but lose on story: TH had 0 M4.5+ in 30 days, Brazil has almost no damaging quakes, and Argentina's quakes are mostly deep with a weak inbound-remittance story. PHP figures on screen come from Gaian (`/api/v2/exchange-rate`, quote `exchangeRate`) |
| Corridor fallback | QR Ph not accepted by the sandbox → **Peru** (Yape, `network: "YAPE"`). Peru also fails → Vietnam with the documented VietQR test string, with the quake story shown as a labelled replay | The only sandbox QR strings in Gaian's docs are VietQR and PIX [verified]; QR Ph in the sandbox is [unverified] |
| Money path | `spend` pulls each payer's share with SAC `transfer_from` straight into a **settlement account** (`G…`, server key). That account signs Gaian's `encodedTransaction` unchanged | Gaian needs `fromAddress` to be a `G…` account and a `MEMO_TEXT` in the payment [verified]. Since protocol 25 a transaction with `InvokeHostFunction` cannot carry a memo (`txSOROBAN_INVALID`) [verified, Stellar docs], so a contract cannot pay a Gaian order directly. The USDC sits in the settlement account for seconds; the README says so |
| Wallets | Passkey smart accounts via `smart-account-kit` 0.11.1 (OpenZeppelin `stellar-accounts` 0.8.0), for mom and for siblings | This is the kit used by the official Stellar guestbook tutorial for third-party `require_auth` [verified] |
| Fees for passkey txs | Same-origin `POST /api/send` → OpenZeppelin Channels testnet (`https://channels.openzeppelin.com/testnet`, free key, fair use) | Launchtube is retired; the SDF relayer proxies only allow their demo origins [verified] |
| Hosting | Vercel Hobby (static web plus one catch-all function); GitHub Actions for CI, deploy and the watcher cron | Free tiers; same deploy pattern as StoppedClock |

## 3. MVP

MVP = the video scenes + what the judge opens by link. Everything else is in §11.

### 3.1 Video (2–4 min, target 3:00)

| # | Time | Scene | All real? |
|---|---|---|---|
| 1 | 0:00–0:20 | Map with the live USGS and EMSC feeds. Event card: "M4.9 · 14 km W of Sarangani · USGS ✓ EMSC ✓ on-chain ✓". Mom's phone: "Line open: ₱… from Ana (Madrid), Luis (Toronto), Marta (London)" | Yes. If no live event lands in the zone before filming, this is the labelled replay (scene 4b) |
| 2 | 0:20–0:40 | The problem: diaspora money after disasters arrives late (sources in the README) | Cited numbers |
| 3 | 0:40–1:15 | Setup: mom creates a passkey wallet in one tap and taps her home; the screen says the coordinates stay on her phone. Ana creates the line. Each sibling joins with a passkey and a cap in their currency, with the USDC value from Reflector | Testnet txs |
| 4 | 1:15–1:45 | Trigger: two watchers attest the event, the registry confirms it, mom's phone proves "home within 100 km" in a few seconds, and the `unlock` tx follows. 4b: the same flow for a real event from the past 7 days, with a **REPLAY** label on screen | Testnet txs |
| 5 | 1:45–2:25 | Pay: mom scans a pharmacy QR Ph. The Gaian quote shows PHP, protocol fee and minimum fee; she confirms with her passkey. One `spend` tx with three transfers opens on stellar.expert, then the Gaian order goes `completed` | Testnet + Gaian sandbox |
| 6 | 2:25–2:40 | Refund: a payout fails (sandbox `x-sandbox-outcome: fail`) and one `settle` tx returns each sibling's share | Testnet + sandbox |
| 7 | 2:40–3:00 | How it uses Stellar: SAC allowances, Soroban, Groth16 on BN254, Reflector, passkeys, Gaian. Business model; what's next | — |

### 3.2 What the judge opens by link

1. **`/`: live feed and map.** USGS and EMSC M4.5+ events for the last 7 days. Each event shows its feeds, the match, its registry status and a stellar.expert link for the attest/confirm transactions.
2. **`/line/:id`: a line (the pinned "Demo family" link on `/`).** Shows:
   - recipient (mom's C-address), the rule (minimum magnitude, radius, open window), the limit;
   - three payers with weights, caps in EUR/CAD/GBP plus their USDC value from Reflector (with the price timestamp), and live allowance and balance;
   - unlock history, with the quake, the proof tx and a REPLAY label where it applies;
   - spends with the spend tx (three transfers), the Gaian payment tx, the order id and status, and the refund tx;
   - every hash links to `https://stellar.expert/explorer/testnet/tx/<hash>` [verified pattern].
3. **`/mom`: mom's screen, mobile first.** Wallet, home, line status, scan → quote → confirm → receipt.
4. **`/join/:lineId` and `/family/new`.** The sibling side.
5. **Stretch (M3, first thing cut): "Try it as mom" on `/`.** The judge creates a passkey wallet on their own device, taps a home near a real event of the last 7 days, and gets a replay line with three server-seeded demo payers. They then run unlock → pay → refund themselves.

### 3.3 Mechanism in one screen

- **Event:** the USGS watcher attests a reading to `quake-registry`; the EMSC watcher attests its matching reading under the same USGS id. The contract checks that the two readings agree (Δt ≤ 60 s, |Δlat| and |Δlon| ≤ 1.0°, |Δmag| ≤ 0.5) and marks the quake confirmed. With 2 watchers the threshold is 2.
- **Unlock:** `line.unlock(line_id, quake_id, proof)` needs no signature: the proof is the authorization. The contract builds the public inputs itself from on-chain data (home commitment, epicentre, radius, cos table), verifies Groth16 on BN254, and opens the line for `open_secs`.
- **Spend:** `line.spend(line_id, amount, order_ref)` with mom's passkey auth. The contract converts each payer's cap through Reflector, splits the amount (shortfall is covered by the others within caps and logged), and calls `transfer_from` for each payer into the settlement account, all in one transaction.
- **Pay:** the server checks the spend on-chain (order ref, amount, arrival), then signs and submits Gaian's XDR from the settlement account. It calls `verify`, polls the order status, and then calls `line.settle(spend_id, paid)`. `paid = false` sends each share back to its payer in one transaction.
- **Replay** is data, not a mode. A line has `since_ms`; a replay line sets it to 7 days back. The UI labels an unlock REPLAY whenever `quake.time_ms < line.created_ms`.

## 4. Acceptance scenarios

Each becomes `AC-xx` and an e2e or unit test. Levels:
- **U** = `cargo test` (soroban testutils) or `vitest`;
- **L** = Playwright against local web + server on testnet;
- **P** = Playwright against the production URL (the live path).

Playwright drives passkeys with a Chromium virtual WebAuthn authenticator (CDP `WebAuthn.addVirtualAuthenticator`).

| ID | Given / When / Then | Level |
|---|---|---|
| AC-01 | **Feed.** Given USGS `4.5_week.geojson` and EMSC `fdsnws/event/1/query?format=json&minmag=4.5`. When `/` loads. Then every marker's magnitude, time and place equal the feed JSON, each event shows which feeds have it, and confirmed events link to their registry tx | U (normalize/match), P |
| AC-02 | **Confirm.** Given a USGS event that also has an EMSC reading inside the tolerances. When `/api/watch/tick` runs. Then both attestations are on-chain and `quake_registry.get(id)` returns the quake. A USGS-only event stays unconfirmed. Readings outside the tolerances never confirm | U, L |
| AC-03 | **Mom onboarding.** When mom taps "Create wallet". Then a smart account exists on testnet (RPC `getLedgerEntries` on its instance). When she taps her home. Then the commitment is computed in the browser and `set_home` lands. No request body or URL in the network log contains her coordinates or salt | L, P |
| AC-04 | **Line and join.** When Ana creates a line for mom's address and three payers join with caps in EUR, CAD and GBP. Then `usdc.allowance(payer, line)` equals each payer's chosen allowance, and the UI shows each cap in USDC from Reflector `lastprice` with a price timestamp at most 15 min old | U, L |
| AC-05 | **Unlock.** Given a confirmed quake with magnitude ≥ the rule, time ≥ `since_ms`, age ≤ 7 d, within the radius of mom's home. When mom's device proves and submits. Then the proof is ready in under 10 s on a mid-range phone, `unlock` succeeds, and `line(id).open_until > now` | U, L |
| AC-06 | **Bad unlock.** Home outside the radius → proving fails locally and nothing is sent. A valid proof for another line or another quake → `unlock` fails with `BadProof`. Unconfirmed, too weak, too old or pre-`since` events → their own errors | U |
| AC-07 | **Replay.** Given a line created with `since_ms = now − 7 d`. When it unlocks with a real quake older than the line. Then every place that shows this unlock carries "REPLAY · real event `<id>` · `<date>`", derived from on-chain times only | U, L, P |
| AC-08 | **Pay a QR.** Given an open line. When mom scans a QR Ph string and confirms. Then: (a) the quote shows PHP amount, `protocolFeeUsd` and `minimumFeeUsd` from Gaian; (b) one `spend` tx carries three SAC `transfer` events, payer → settlement, adding up to `settlementAmount`; (c) the settlement account submits Gaian's XDR with the order memo; (d) `verify` returns `status 1`; (e) the order reaches `status 10 completed`, within 120 s of the quote; (f) `settle(paid=true)` lands; (g) the receipt links all three hashes | L, P |
| AC-09 | **Shortfall.** One payer's `min(balance, allowance)` is below their share → the others cover it within their caps, shares sum exactly to the amount (in stroops), and the fairness ledger records the difference. Not coverable → `InsufficientLine` before any Gaian order | U |
| AC-10 | **Refund.** Given a spend whose order ends `failed`, `cancelled` or `expired`, and whose payment did not land and cannot land any more (past its time bounds; server-api.md §7 step 6). When the server sees the terminal status. Then one `settle(paid=false)` tx returns each payer exactly their share, the line's used amount is restored, and the UI shows "Refunded" with the hash. A closed order whose payment landed, or whose XDR is gone, is not refunded: the UI shows "needs review" | U, L, P |
| AC-11 | **Limits.** Spending above the remaining limit or after `open_until` → `OverLimit` or `LineClosed`. The web finds this by simulating `preview` before it asks Gaian for an order | U, L |
| AC-12 | **No secrets in the client.** The built `web/dist` contains no `S…` secret seed (`S[A-Z2-7]{55}`), no `GAIAN_`, `SECRET` or `CHANNELS` strings, and no `VITE_*` variable whose name holds KEY or SECRET. All Stellar RPC traffic from the browser goes to `/api/rpc` | U (script), P |
| AC-13 | **Live path (prod, testnet).** `/api/health` returns `network: testnet`, the latest ledger, both contract ids and the settlement USDC balance. The replay flow AC-07 → AC-08 → AC-10 passes end to end on the production URL. Runs on `workflow_dispatch` and at each milestone gate, not on every push (sandbox and Channels fair use) | P |
| AC-14 | **Quality.** `/`, `/line/:id` and `/mom` have no serious or critical axe violations at 390, 768 and 1440 px | L |

## 5. Milestones by day

Owners: **A** = contract + ZK (Rust/Soroban, `circuits/`, `packages/zone-proof`). **B** = server + web (TypeScript). The split holds whoever ends up as A or B. Times are UTC. A gate is passed when its demo runs on the production URL.

| Milestone | Window | A | B | Gate demo |
|---|---|---|---|---|
| **M0 skeleton, CI, deploy** | Thu 17.12 eve → Fri 18.12 12:00 | Cargo workspace; empty `line` and `quake-registry` building with `stellar contract build`; circuit skeleton compiling with circom | npm workspaces; `web/` and `server/` skeleton; `/api/health` via `/api/rpc`; `scripts/verify` (cargo fmt/clippy/test, contract build, `tsc`, vitest, dependency-cruiser, web build, AC-12 scan); `ci.yml`; `deploy.yml` (green main → `vercel deploy --prod`; `VERCEL_ORG_ID`/`VERCEL_PROJECT_ID` vars, `VERCEL_TOKEN` secret set by the owner); `.env.example`, `LICENSE` (MIT), README skeleton; `docs/architecture/contracts/*` written first | Prod URL shows the skeleton; health shows the live testnet ledger. Day-1 checks 1–6 run in parallel (§10) |
| **M1 core on mocks** | Fri 18.12 → 23:59 | `share-split` and `zone-check` with unit tests; `quake-registry` and `line` with all functions and errors (AC-02, 04–07, 09–11 at U); the circuit with a single-party setup and committed `vk.json`; a real snarkjs proof verifies in `cargo test`; `zone-proof` proves in a Node test | Screens `/`, `/line/:id`, `/mom` and `/join` on recorded fixtures (real USGS, EMSC and Gaian sandbox responses, test-only); server routes with the Gaian HMAC client tested against the docs' signing example; watchers' matching (AC-01, 02 at U) | Click through every screen on fixtures; `cargo test` and `vitest` green |
| **M2 live services** | Sat 19.12 → 14:00 | Contracts on testnet (`deployments/testnet.json`, ids only); bindings from `stellar contract bindings typescript`; Groth16 verify measured on testnet | Watchers live (cron + tick); passkey wallets through `/api/send` → Channels; `scripts/seed` (friendbot, testnet DEX XLM → USDC, demo payers); Gaian sandbox live; settle and refund wired | AC-08 and AC-10 green once on prod (AC-13) |
| **M3 UX** | Sat 19.12 → 23:59 (code freeze) | Help B; error texts for contract errors | Style per §12; REPLAY labels; receipts; three widths; axe (AC-14); README complete; stretch "Try it as mom" | Full judge path on prod; video shot list frozen |
| **Last day: no milestone** | Sun 20.12 → 20:00 | Live run: watch for a live PH event ≥ M4.5 within the demo radius, otherwise use the labelled replay. Record the video, edit it, write the form texts, submit. Re-check the live URL and repo after submitting | | Submitted by 20:00 UTC |

External blockers (Gaian key and KYC, Channels key, Vercel token, Naezo's Passport) have a hard date of **Sat 19.12 12:00 UTC**. The cut plan (§9) fires at the times given there, not later.

## 6. Hackathon repo requirements

- **Public GitHub repo, linked to the team in Stellar Passport.** Every member needs their own Passport builder profile with GitHub connected, or the team is disqualified. Naezo must create his and join "Nightloom Development" before submission (he is not in the team today [verified]). Repo history starts from the hackathon window.
- **README** answers, in this order:
  - **What does it do?**
  - **How does it use Stellar?** SAC `approve`/`transfer_from`, the Soroban contracts and their testnet ids, Groth16 on BN254 host functions, Reflector testnet FX, passkey smart accounts (OpenZeppelin `stellar-accounts`), Channels fee sponsorship, Gaian on testnet USDC.
  - How to run it locally.
  - Live demo URL and video link.
  - The five Trustless Work questions: who the customer is, proof of pain (sources), a working transaction end to end (stellar.expert links), the revenue hypothesis (free for families, 0.5% per payout, NGO pre-arranged disaster cash), first user.
  - Honest notes:
    - the settlement account holds USDC for seconds;
    - watchers are run by us in the demo, and EMSC sometimes republishes USGS (field `auth: "NEIC"`);
    - single-party trusted setup;
    - REPLAY is a real past event;
    - the refund source (see Day-1 check 1c).
  - Roadmap.
- **`.env.example`** lists every variable from ARCHITECTURE.md with no values.
- **`LICENSE`**: MIT.
- **Video**: 2–4 minutes, public link in the README and the form.
- Form fields to prepare: Project name, Repository, Live demo, Demo video, What does it do?, How does it use Stellar?, Builder Profile URL, GitHub Profile URL. Track: Payments & Remittances. Whether to also enter the Gaian sponsor track is the owner's call (one track field per submission).

## 7. Interfaces

Exact signatures live in `docs/architecture/contracts/` (outlines in ARCHITECTURE.md). Modules are written against those files. A module whose neighbour isn't ready codes against a mock of the contract file, never against guesses.

## 8. Invariants

Each one has a machine check in `scripts/verify` or in e2e.

| ID | Invariant | Check |
|---|---|---|
| INV-1 | **Testnet only.** Passphrase `Test SDF Network ; September 2015`; RPC `https://soroban-testnet.stellar.org` behind the proxy; Gaian `https://sandbox.gaian.network`. No mainnet passphrase, mainnet RPC or `api.gaian.network` anywhere in the repo | grep in `verify` |
| INV-2 | **No keys in the repo or in `VITE_*`.** Secrets live only in server env (Vercel env and GitHub secrets). The web reads public ids (contract ids, WASM hash, verifier address) from `deployments/testnet.json` and needs no `VITE_*` variables | AC-12 scan + secret-pattern grep over tracked files |
| INV-3 | **RPC goes through the server proxy** `/api/rpc`, with a method allow-list and no `sendTransaction`. Browser writes go only through `/api/send`, which forwards to Channels only calls to our two contracts plus smart-account deploys | unit tests on the allow-lists; e2e network log |
| INV-4 | **The demo lives on free tiers:** Vercel Hobby, public testnet RPC, Channels testnet (fair use), Gaian sandbox, USGS/EMSC (no key), OpenFreeMap tiles, GitHub Actions on a public repo | dependency review at each gate |
| INV-5 | **Port 3000 is not used.** Web dev on 5173, server dev runner on 8787 (Vite proxies `/api`). Never `vercel dev`, which defaults to 3000 | grep for `3000` in config |
| INV-6 | **Everything in English:** code, comments, docs, UI, commits, PR titles | commit-msg check, review |
| INV-7 | **Every number on screen comes from a real call:** chain reads, simulations, Gaian, Reflector, USGS/EMSC. Fixtures live only under `**/fixtures/` and are not imported by production code | dependency-cruiser rule `no-fixtures-in-prod` |
| INV-8 | **Coordinates and salt never leave mom's device.** They are kept in IndexedDB. Only the commitment goes on-chain | AC-03 |
| INV-9 | **The settlement key signs only Gaian XDR it has checked:** destination = order `depositAddress`, asset = `tokenAddress`, amount = `settlementAmount`, memo = order `memo`, source = settlement. It signs only after the matching on-chain spend is found. The XDR is signed unchanged | unit test with a tampered XDR |
| INV-10 | **The contract builds Groth16 public inputs from its own storage.** The caller supplies only the proof | unit test: a proof with substituted inputs fails |

## 9. Cut plan, in order

Before item 1, drop the stretch "Try it as mom"; the judge still has the demo line and the video.

| # | If… (deadline UTC) | Then | We lose |
|---|---|---|---|
| 1 | ZK fails: Day-1 check 3 fails, or no verified unlock on testnet by Sat 19.12 12:00 | **Public coarse grid cell.** The home is stored as a public 0.5° × 0.5° cell index; `unlock` checks that the epicentre is within radius + the cell's half-diagonal of the cell centre, in integer math on-chain. `circuits/` and `zone-proof` are dropped; `zone-check` keeps the same entry point | Privacy of the home (≈ 55 km cell) and the "ZK on Soroban" bonus tool; Passkey and Reflector remain |
| 2 | Several payers fail: Day-1 check 4 fails, or the 3-payer spend isn't green by Sat 19.12 12:00 | **One payer.** `share-split` runs with n = 1; the line UI shows one sibling | The "three continents, one tx" shot |
| 3 | The second feed fails: EMSC unreachable or matching unreliable by Sat 19.12 12:00 | **USGS only** with `threshold = 1`. The UI and README say "single feed (USGS); EMSC confirmation on the roadmap" | The quorum claim |
| 4 | Gaian fails: no sandbox order `completed` by Sat 19.12 20:00 | **SEP-24 withdraw on `testanchor.stellar.org`.** Its `stellar.toml` lists `TRANSFER_SERVER_SEP0024 = https://testanchor.stellar.org/sep24` and `WEB_AUTH_ENDPOINT = https://testanchor.stellar.org/auth`, and `/sep24/info` allows USDC withdraw [verified]. The settlement account does SEP-10, opens `POST /transactions/withdraw/interactive` (per SEP-24) for mom in a popup, and pays the anchor's withdraw account with its memo. "Scan a QR" becomes "cash out to a local account" | The QR scene and the Gaian sponsor track |

## 10. Day-1 checks (Thu 17.12 evening – Fri 18.12)

Keys and accounts for these checks are created by the owner (or by A/B on their machines), by hand. Results go to `docs/spec/DAY1.md`.

| # | Check | How | Pass | Fail → |
|---|---|---|---|---|
| 1a | **Gaian sandbox order to `completed`.** Owner B | Owner creates a sandbox key in the Client Admin portal. Then: `POST /api/v2/users` → `POST /api/v2/users/{id}/kyc` (test data; nationality `US` worked for SettleGuard) → poll `GET /api/v2/users/{id}/markets` until the market is `APPROVED` → `POST /api/v2/quote` (`chainId 148`, `settlementCurrency USDC`, `fromAddress` = a testnet `G…`) → `POST /api/v2/orders` → sign the XDR unchanged and submit → `POST /api/v2/orders/{id}/verify` → `GET /api/v2/orders/{id}` | `status 10 completed` with the documented VietQR string. Record `protocolFeeUsd`, `minimumFeeUsd`, total time, and `GET /api/v2/limits/user` | Cut 4 after the deadline; until then debug the HMAC (base64 with `=` padding kept, canonical body, `X-Request-ID`) |
| 1b | **QR Ph in the sandbox** | Same flow with a QR Ph string (owner supplies one) and `country: "PH"` | `completed` | Try Peru with `network: "YAPE"`, then Vietnam (§2) |
| 1c | **Refund source** | Same flow with header `x-sandbox-outcome: fail` | Order `failed` and Gaian sends the USDC back to `fromAddress`: refunds come from returned funds | Gaian keeps it: refunds after a failed **payout** are advanced from the settlement account's float, and the README and UI say "Standby advances the refund". Refunds before payment (expired order, payment not landed) are always from the returned spend |
| 2 | **Does Gaian `verify` accept a transfer from a contract?** | Docs already say no: `fromAddress` must be `G…` and the memo is checked; Soroban txs can't carry a memo. Confirm once: quote with `fromAddress` = settlement, then send the amount by a SAC `transfer` invoked from a contract call (no memo) and call `verify` | Unexpected `status 1` → drop the settlement account and pay from the contract | Expected `status 2` → the settlement-account design stands (default) |
| 3 | **Groth16 on BN254 on testnet.** Owner A | soroban-sdk 30.0.0 with **no feature flag**: `env.crypto().bn254()` → `g1_msm`, `g1_add`, `pairing_check` (`hazmat-crypto` is only needed for Poseidon permutations, which we don't call). Base it on `stellar/soroban-examples/groth16_verifier/contracts/bn254_verifier` (tested only with gnark fixtures) and on `vicentewolde/run-or-pay` (circom/snarkjs proofs, verified on testnet) | `zone` circuit proof verifies on testnet; a tampered input is rejected; simulated CPU instructions < 100 M (limit 400 M per tx [verified]; host-cost estimate ≈ 27 M, computed, not measured) | Cut 1 |
| 4 | **`transfer_from` from three payers in one invocation** | Test contract: `approve` from 3 accounts (one of them a smart account), then one call that does 3 × `transfer_from(spender = contract, from = payer_i, to = settlement)` | One tx hash with 3 `transfer` events, visible on stellar.expert. Record the largest `live_until_ledger` the SAC accepts (bounded by the network's max entry TTL; read with `stellar network settings`) | Cut 2 |
| 5 | **Reflector FX from inside a contract** | Simulate a test call that does `ReflectorPulseClient::lastprice(Asset::Other("EUR"))` on `CCSSOHTB…NV4W` (interface copied from the reflector-contract README) | `Some(PriceData)` with `timestamp` ≤ 900 s old; same for CAD and GBP | Show caps in USD only and keep Reflector as an off-chain display (weaker); corridor unchanged |
| 6 | **Passkey wallet + sponsored third-party call** | `SmartAccountKit` with testnet `accountWasmHash c514d35e…b9e1` and `webauthnVerifierAddress CC7EKIHQ…OM3F` (from the kit's `demo/.env.example` [verified]); `relayerUrl: "/api/send"` → Channels testnet key (owner generates it at `https://channels.openzeppelin.com/testnet/gen`); `createWallet`, then `signAndSubmit` of a binding call to a test contract with `require_auth` on the wallet | Success hash on stellar.expert from the stable prod domain | Our own sponsor: a server `G…` account is the tx source, re-simulates, and signs the envelope; the wallet signs only its auth entries |
| 7 | **Feed matching** — **done 17.12** | USGS vs EMSC, PH box, 30 days | **PASS**: 13/13 matched, Δt ≤ 6 s, distance ≤ 29 km, Δmag ≤ 0.3; tolerances set with margin | — |

## 11. Out of scope / Roadmap

- Manual unlock by k of n siblings for a large bill (the "chip in for the hospital" mode).
- On-chain PHP rate guard against Reflector (needs PHP on testnet or mainnet launch).
- A third watcher (GDACS answers JSON today [verified]) and watchers run by independent operators.
- Proving on mom's behalf while her app is closed: in the MVP the line opens when her app is open or next opened.
- NGO mode: one pool, many recipients, the same contract.
- Per-line allowances: in the MVP, SAC allowance is per (payer, line contract), so a payer in two lines shares one allowance. The contract enforces per-line caps and requires the payer's signature to join a line.
- Paper card for parents without a phone (idea №2), card payouts, Fystack, Trustless Work.
- Multi-party trusted setup; antimeridian handling in the radius check; push or SMS alerts; mainnet.

## 12. Front end

The style is the one the owner approved on Cordon:
- dark theme with neutrals tinted toward the brand, **one accent colour**, green and yellow only for statuses;
- Geist (`geist` 1.10.0), `lucide-react` icons, animations in plain CSS;
- a large heading on each screen with its second half in the brand colour;
- one motif taken from the product: a **seismograph trace**. It stays flat while the line is on standby, spikes when an event is confirmed, and is used for the summary bar and the unlock moment;
- live previews: a cap typed in EUR shows its USDC value and the Reflector timestamp as you type;
- a summary bar on top; toasts for chain events; the tab state kept in the URL;
- no decoration clipped by card edges.

Map: `maplibre-gl` 6.22.0 with the OpenFreeMap style `https://tiles.openfreemap.org/styles/dark` (200 OK [verified], no key). The home is never drawn on any screen except mom's own. The proposed accent is signal orange; the owner may change it.

## Appendix A. Verified versions and endpoints (17.12)

- **Stellar:**
  - testnet protocol 30;
  - recommended tooling soroban-sdk **30.0.0**, Stellar CLI **30.0.1**, `@stellar/stellar-sdk` 17.4.0 recommended (17.5.0 latest);
  - `tx_max_instructions` 400,000,000 on testnet;
  - USDC (Circle testnet) `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (derived with the SDK);
  - XLM SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`;
  - the testnet DEX has XLM/USDC liquidity.
- **ZK:**
  - circom 2.2.3, circomlib 2.0.5 (`Poseidon(3)`);
  - snarkjs: pin **0.7.6** (0.8.x appeared 10–17.12 without release notes);
  - `groth16.fullProve(input, wasm, zkey)` in a Web Worker;
  - G2 bytes for Soroban are `X.c1‖X.c0‖Y.c1‖Y.c0`, so swap each pair from snarkjs JSON;
  - the closest existing circuit template is `lofischler-boop/Proof-App` `zk/location.circom` (microdegrees + offset, `Num2Bits(32)`, `(dLat·1000)² + (dLon·cosK)² ≤ (R·1000)²`).
- **Gaian v2:**
  - base `https://sandbox.gaian.network`;
  - HMAC headers `X-Gaian-Key`, `X-Gaian-Signature`, `X-Gaian-Timestamp`, `X-Request-ID`;
  - endpoints `POST /api/v2/parseQr`, `POST /api/v2/quote`, `POST /api/v2/orders`, `POST /api/v2/orders/{id}/verify`, `GET /api/v2/orders/{id}`, `GET /api/v2/exchange-rate`, `GET /api/v2/limits/user`;
  - users and KYC: `POST /api/v2/users`, `POST /api/v2/users/{id}/wallets`, `POST /api/v2/users/{id}/kyc`, `GET /api/v2/users/{id}/markets`;
  - quotes last 120 s; the sandbox header `x-sandbox-outcome`;
  - `@gaian-network/sdk` 2.0.0 lacks `fromAddress`, chain 148 and `memo` in its types, so we use our own HMAC client per the docs.
- **Feeds:**
  - USGS `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson` and `/fdsnws/event/1/query?eventid=<id>&format=geojson`;
  - EMSC `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmag=…&minlat=…`, event page `https://www.seismicportal.eu/eventdetails.html?unid=<unid>`, websocket `wss://www.seismicportal.eu/standing_order/websocket`.
- **Wallet:**
  - `smart-account-kit` 0.11.1 (`SmartAccountKit`, `createWallet`, `connectWallet`, `signAndSubmit`); `rpId` = page hostname, so use one stable production domain (Vercel preview URLs won't share passkeys);
  - Channels client `@openzeppelin/relayer-plugin-channels` 0.21.1.
- **[unverified]:**
  - QR Ph in the sandbox; the crypto refund on a failed on-chain payout;
  - Vercel Hobby function limits (design every API call to finish in < 10 s);
  - GitHub cron punctuality (5-minute minimum, often late);
  - browser proof time for our circuit (< 1,000 constraints expected).
