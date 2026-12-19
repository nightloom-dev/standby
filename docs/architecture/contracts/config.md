# Interface: configuration

Between: `scripts/` ⇄ `web/`, `server/`, `e2e/`. Two things: the public deployment file and the server environment.
Sources: SPEC §2, §6, INV-1, INV-2, AC-12, appendix A; the ARCHITECTURE "Interfaces" table. Neighbours: [line.md](line.md), [quake-registry.md](quake-registry.md), [server-api.md](server-api.md).

This file holds names and shapes only. It holds no values.

## 1. `deployments/testnet.json`

Public ids only. Written by `scripts/deploy-contracts`. Read by the web (bundled), the server and `e2e/`. The web needs no `VITE_*` variable (INV-2).

```ts
type Deployment = {
  line: string;
  quakeRegistry: string;
  usdcSac: string;
  reflectorFx: string;
  settlement: string;
  watchers: { usgs: string; emsc: string };
  smartAccount: { accountWasmHash: string; webauthnVerifier: string };
};
```

| Key | Kind | What it is | Where the value comes from |
|---|---|---|---|
| `line` | contract id (`C…`) | The `line` contract (line.md) | `scripts/deploy-contracts` |
| `quakeRegistry` | contract id (`C…`) | The `quake-registry` contract (quake-registry.md) | `scripts/deploy-contracts` |
| `usdcSac` | contract id (`C…`) | Circle testnet USDC Stellar Asset Contract, `CBIELTK6…DAMA` | fixed, SPEC appendix A |
| `reflectorFx` | contract id (`C…`) | Reflector testnet FX oracle, `CCSSOHTB…NV4W` | fixed, SPEC §2 |
| `settlement` | account id (`G…`) | The settlement account: receives every share in `spend`, pays Gaian, signs `settle` | testnet keypair |
| `watchers.usgs` | account id (`G…`) | The watcher registered for feed `usgs` | testnet keypair |
| `watchers.emsc` | account id (`G…`) | The watcher registered for feed `emsc` | testnet keypair |
| `smartAccount.accountWasmHash` | 64 hex characters | WASM hash of the passkey smart account (`c514d35e…b9e1`) | fixed, SPEC §10 check 6 |
| `smartAccount.webauthnVerifier` | contract id (`C…`) | WebAuthn verifier contract (`CC7EKIHQ…OM3F`) | fixed, SPEC §10 check 6 |

Rules:

- No secret seed, no API key, no token. Only ids that are already public on-chain.
- The addresses given to the constructors must equal this file: `line` gets `usdcSac`, `quakeRegistry`, `reflectorFx`, `settlement`; `quake-registry` gets `watchers`.
- The public keys of `SETTLEMENT_SECRET`, `WATCHER_USGS_SECRET` and `WATCHER_EMSC_SECRET` must equal `settlement`, `watchers.usgs` and `watchers.emsc`. The server checks this at start and refuses to sign otherwise.
- The settlement account holds a USDC trustline and testnet XLM for fees. `scripts/seed` sets both up.
- The bindings carry no ids: a new `line` or `quakeRegistry` id changes only this file. A change to a contract's interface means new bindings: run `scripts/bindings` in the same PR (ADR-0005).
- Not in this file: the network passphrase (the testnet constant of SPEC INV-1, a code constant) and the RPC URL (`/api/rpc` for the web, `STELLAR_RPC_URL` for the server).

## 2. Server environment

Read only by `server/` (and by `e2e/` and `scripts/` where noted). Never by the web, never in a `VITE_*` variable, never in the repo (INV-2, AC-12). `.env.example` lists the same names with empty values.

"Owner" is the project owner of SPEC §10. "Secret: yes" means the value must not appear in logs, PR text or the repo.

| Variable | Secret | What it is | Who creates it |
|---|---|---|---|
| `STELLAR_RPC_URL` | no | The Stellar testnet RPC endpoint (SPEC INV-1). Used by the server and as the upstream of `/api/rpc`. | Deployment config |
| `GAIAN_API_KEY` | yes | Gaian sandbox API key, sent as `X-Gaian-Key`. | Gaian Client Admin portal |
| `GAIAN_API_SECRET` | yes | Gaian sandbox secret that signs `X-Gaian-Signature` (HMAC). | Gaian Client Admin portal |
| `GAIAN_USER_ID` | no | Id of the Gaian sandbox user with test KYC whose wallet is the settlement account. | Gaian `POST /api/v2/users` |
| `SETTLEMENT_SECRET` | yes | Secret seed of the settlement account. Signs Gaian's XDR (INV-9) and `line.settle`. | Testnet keypair |
| `WATCHER_USGS_SECRET` | yes | Secret seed of the USGS watcher. Signs `attest` for feed `usgs`. | Testnet keypair |
| `WATCHER_EMSC_SECRET` | yes | Secret seed of the EMSC watcher. Signs `attest` for feed `emsc`. | Testnet keypair |
| `CHANNELS_API_KEY` | yes | OpenZeppelin Channels testnet key. `/api/send` uses it to forward allow-listed transactions. | OpenZeppelin Channels testnet |
| `TICK_TOKEN` | yes | Random string. `POST /api/watch/tick` accepts only `Authorization: Bearer` with this value. | Generated secret (also in GitHub Actions for `watch.yml`) |
| `ALLOWED_ORIGIN` | no | The one origin whose `POST` requests the server accepts. Unset on Vercel, it is `https://` + `VERCEL_PROJECT_PRODUCTION_URL`; the dev runner sets the Vite origin. | Deployment config |
| `DEPLOY_SECRET` | yes | `scripts/` only, never the server: secret seed of the deployer, the `admin` of both contracts. `scripts/deploy-contracts` signs with it. | Local deployer `.env` only; not in Vercel (ADR-0004) |
| `DEMO_PAYER_SECRETS` | yes | Secret seeds of the three demo payers, comma-separated. Used by `scripts/seed` and `POST /api/demo/family` (ADR-0005, ADR-0007). | Testnet keypairs |

Rules:

- Production values live in Vercel env. Local values live in an untracked `.env`. CI values live in GitHub Actions secrets.
- Keys and accounts are created by hand by the owners (SPEC §10).
- All of this is testnet and sandbox only (INV-1).
- A new variable is added here and in `.env.example` in the same PR.
- GitHub Actions also holds `VERCEL_TOKEN` (secret), `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` (variables) for `deploy.yml`. The server does not read them, so they are not in `.env.example`.

## Decisions made here

1. `Deployment` has exactly the keys of the ARCHITECTURE outline; no network name, passphrase or RPC URL is added.
2. The server compares the public keys of its three signing secrets with `deployments/testnet.json` at start.
3. `DEMO_PAYER_SECRETS` is a comma-separated list.
4. `ALLOWED_ORIGIN` is a single origin, not a list.
5. `GAIAN_USER_ID` and `STELLAR_RPC_URL` are not secrets but stay in server env, as ARCHITECTURE lists them.
6. In this file the fixed public ids are shortened the way SPEC and ARCHITECTURE shorten them; the full strings are in SPEC §2 and appendix A.

## Notes

1. `DEMO_PAYER_SECRETS` is used by both `scripts/seed` and `POST /api/demo/family` (ADR-0005, ADR-0007).
2. `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, and `VERCEL_TOKEN` are GitHub Actions deployment settings only and are not read by the server.
3. `@stellar/stellar-sdk` is pinned to `17.5.0` across workspaces.
