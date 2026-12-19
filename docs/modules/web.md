# web

**Purpose.** The browser app (Vite + React). For now one placeholder screen that proves the path web → `/api` → testnet RPC.

**Entry.** `web/index.html` loads `web/src/main.tsx`. Dev: `npm run dev -w web` on port 5173; Vite proxies `/api` to the server dev runner on `http://localhost:8787`, so start `npm run dev -w server` too. Build: `npm run build` writes `web/dist`, which `scripts/scan-bundle.mjs` then checks (AC-12).

**Routes so far.** `/` fetches `GET /api/health`, parses it with `healthSchema` from `@standby/api` and shows the network and the latest ledger.

**Modules.** `src/wallet/`: the passkey wallet, see [wallet.md](wallet.md). No screen uses it yet.

**Rules.** No `VITE_*` variables. Every request goes to the same origin under `/api`. The web imports only `packages/*`.
