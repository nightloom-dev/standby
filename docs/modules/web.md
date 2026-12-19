# web

**Purpose.** The browser app (Vite + React): the quake feed, a family line, mom's phone, joining a line and creating one.

**Entry.** `web/index.html` loads `web/src/main.tsx`, which wires the real ports. Dev: `npm run dev -w web` (port `WEB_PORT`, default 5173); Vite proxies `/api` to the server dev runner on `API_PORT` (default 8787). Build: `npm run build` writes `web/dist`, which `scripts/scan-bundle.mjs` then checks (AC-12).

**Preview.** `/preview/*` on the dev server serves `web/preview.html`, which mounts the same `App` on `web/fixtures` (a stateful fake chain, Gaian sandbox, zone prover, passkey wallet and home store). Nothing in it calls the server or the network; a reload starts the story over. The production build leaves it out, and dependency-cruiser keeps `web/fixtures` out of `web/src`.

**Ports.** `web/src/ports.ts` is the one seam: every server, chain, wallet, prover and device call goes through `usePorts()`. `main.tsx` fills the HTTP routes from `web/src/http`; the rest throw `UNAVAILABLE` until their module lands.

**Routes.**
- `/` feed: map and list of M4.5+ events, both feeds and the on-chain registry, `?days=` and `?quake=`.
- `/line/:id` a line: summary, rule, payers with caps in their currency, fairness ledger, spends with receipts, unlocks with REPLAY.
- `/mom` mom's phone: passkey wallet, home on this phone, link home to the line, unlock on a confirmed quake (zone proof), pay a merchant QR (quote, passkey, receipt or refund).
- `/join/:id` a payer joins with a cap in their currency; `/family/new?recipient=` creates a line.

**REPLAY.** An unlock or quake older than the line's creation is labelled REPLAY wherever it shows (`web/src/receipts`).

**Tests.** `npm test` runs the unit tests; `npx playwright test e2e/screens.spec.ts` clicks every screen of the preview at 390, 768 and 1440 px with axe, and writes full-page shots to `test-results/screens/`.

**Modules.** `src/wallet/`: the passkey wallet, see [wallet.md](wallet.md). No screen uses it yet.

**Rules.** No `VITE_*` variables. Every request goes to the same origin under `/api`. The web imports only `packages/*`.
