# web

**Purpose.** The browser app (Vite + React): the quake feed, a family line, mom's phone, joining a line and creating one.

**Entry.** `web/index.html` loads `web/src/main.tsx`, which wires the real ports. Dev: `npm run dev -w web` (port `WEB_PORT`, default 5173); Vite proxies `/api` to the server dev runner on `API_PORT` (default 8787). Build: `npm run build` writes `web/dist`, which `scripts/scan-bundle.mjs` then checks (AC-12).

**Preview.** `/preview/*` on the dev server serves `web/preview.html`, which mounts the same `App` on `web/fixtures` (a stateful fake chain, Gaian sandbox, zone prover, passkey wallet and home store). Nothing in it calls the server or the network; a reload starts the story over. The production build leaves it out, and dependency-cruiser keeps `web/fixtures` out of `web/src`.

**Ports.** `web/src/ports.ts` is the one seam: every server, chain, wallet, prover and device call goes through `usePorts()`. `main.tsx` fills the HTTP routes from `web/src/http`, the chain from `web/src/chain` (`packages/chain` bindings through `/api/rpc`, writes signed by `web/src/wallet`), the home from `web/src/home.ts` (IndexedDB) and the zone from `web/src/zone.ts`. Without the ids of `deployments/testnet.json` the chain ports throw `UNAVAILABLE`.

**No ZK** (MILESTONES.md, 2026-12-20). `set_home` gets 32 zero bytes (ADR-0005, INV-8), `zone.ts` checks the radius on the phone as a hint only, and `unlock` gets a proof of zero bytes, which it ignores.

**Chain history.** Spends, unlocks and a recipient's lines come from the RPC's events, which it keeps for about 7 days.

**Routes.**
- `/` feed: map and list of M4.5+ events, both feeds and the on-chain registry, `?days=` and `?quake=`.
- `/line/:id` a line: summary, rule, payers with caps in their currency, fairness ledger, spends with receipts, unlocks with REPLAY.
- `/mom` mom's phone: passkey wallet, home on this phone (with a shortcut to the latest confirmed quake and a button to change home on standby), connect 3 demo siblings (`POST /api/demo/family`, ADR-0007) or share a family invite link, link home to the line, unlock on a confirmed quake (no zone proof, see above), pay a merchant QR (with a sandbox pharmacy QR preset; quote, passkey, receipt: paid, refunded or needs review).
- `/join/:id` a payer joins with a cap in their currency; `/family/new?recipient=` creates a line.

**Mom's payment** (`web/src/screens/payment.ts`, server-api.md §7). Each step done stays done, so "Try again" runs only what is left. An order's spend is signed at most once: the passkey is asked only after the web notes the last ledger at which that signature can land (`SIGNATURE_LEDGERS`, which the wallet passes to the kit, plus a lag margin for events). If the call fails in a way that may have landed (table below), the web watches the line's spends for that order until then; a spend that never shows is `SPEND_LOST`, and only a new quote and order go on. From the passkey on, Back goes to the line, never to a new quote. `/api/pay/send` is repeated while Gaian's verify says 0; its CONFLICT there means the order is no longer open after the spend. A send that answers has our payment in a ledger, so its `paymentTxHash` is kept at once, and a repeat that fails only ends the repeats: the poll decides. The poll ends on `paid`, `refunded` or `review`; a pending spend whose order says `review` shows "Needs review" on the receipt, the line's spends and the payment column (the shares stay held until a person settles it with Gaian); its note says our payment went out when `paymentTxHash` is set, and otherwise that Gaian's transaction failed the checks. A `refunded` outcome with `paymentTxHash` set is a refund Standby advanced after a failed payout; the receipt says so.

**Sign failures** (`NEVER_SENT` in `payment.ts`), read off the `code` of whatever `wallet.signAndSubmit` rejects with. "Sent nothing": the order is free again, the screen shows that code's own text, and "Try again" signs the same order while the quote holds (after it, "Get a new quote"). "May have landed": the watch above.

| `code` | Where it comes from | Group |
| --- | --- | --- |
| `CANCELLED` | WebAuthn `NotAllowedError` or `AbortError`: the prompt closed, no signature | sent nothing |
| `NO_WALLET` | the kit's `WalletNotConnectedError`, raised before the prompt (the kit's `dist/kit/tx-ops.js` line 428, `dist/kit/webauthn-ops.js` line 59) | sent nothing |
| `UNAVAILABLE` | no deployment in this build (`main.tsx`) | sent nothing |
| `RELAY_REFUSED` | `/api/send` answered 403: it forwards nothing (server-api.md §6), and the kit's relayer client does not retry | sent nothing |
| `NotFound`, `LineClosed`, `OverLimit`, `InsufficientLine`, `StaleRate`, `UnknownCurrency` | the simulation of `line.spend` before the passkey (line.md §6); the port gives these names to nothing else | sent nothing |
| `UPSTREAM` | `/api/send` 502 or the relay timed out: Channels may have the transaction | may have landed |
| `FAILED` | anything else from the kit: a contract error in its simulation after the signature, a 400 or 500 from `/api/send`, a confirmation that timed out | may have landed |
| any other code, or none | `NETWORK`, `BAD_RESPONSE`, a plain `Error` | may have landed |

**REPLAY.** An unlock or quake older than the line's creation is labelled REPLAY wherever it shows (`web/src/receipts`).

**Tests.** `npm test` runs the unit tests; `npx playwright test e2e/screens.spec.ts` clicks every screen of the preview at 390, 768 and 1440 px with axe, and writes full-page shots to `test-results/screens/`.

**Modules.** `src/wallet/`: the passkey wallet, see [wallet.md](wallet.md). No screen uses it yet.

**Rules.** No `VITE_*` variables. Every request goes to the same origin under `/api`. The web imports only `packages/*`.
