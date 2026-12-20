# chain

**Purpose.** `@standby/chain`: typed TypeScript clients of the two deployed contracts, `line` and `quake-registry`, for the server and the web. Generated, never edited by hand. Owner: naezo (see `OWNERS`). Paths: `packages/chain/`. Contracts: `docs/architecture/contracts/line.md`, `quake-registry.md`, `config.md` §1. Related ADR: ADR-0002 (`@standby/chain`, `buffer`).

**Entry.** `packages/chain/src/index.ts` (the package `exports` points at the `.ts` source):

```ts
import { line, quakeRegistry } from "@standby/chain";
```

**Exports.**

| Export | What it is |
| --- | --- |
| `line.Client` | `ContractClient` of `line`: one method per contract function (line.md §3); each returns an `AssembledTransaction` (simulate, then `signAndSend` or hand the XDR to `/api/send`). |
| `line` types | `Rule`, `Cap`, `Share`, `Payer`, `LineView`, `SpendView`, `LedgerEntry`, `Proof`, `VerificationKey`; `SpendStatus` (const object + type); `Errors` (code → message, line.md §6). |
| `quakeRegistry.Client` | `ContractClient` of `quake-registry`: `attest`, `get`, `readings`. |
| `quakeRegistry` types | `Reading`, `Quake`; `Errors` (quake-registry.md §6). |

Both `Client`s take `ContractClientOptions` (`contractId`, `networkPassphrase`, `rpcUrl`, signer). The files carry **no contract ids**: callers read them from `deployments/testnet.json` (module deploy). Integers follow the SDK: `u32` is `number`, `u64`/`i128` are `bigint`, `BytesN` is `Buffer`.

**Files.**

- `src/line.ts`, `src/quake_registry.ts`: written by `scripts/bindings` from the built wasm (`stellar contract bindings typescript`), then made erasable for `node --experimental-strip-types` (type-only imports, no parameter property, `enum` → const object) and stripped of the unused `static deploy`. They start with `// @ts-nocheck`.
- `src/sdk.ts`: the SDK imports both generated files share (one place instead of a clone per file) and the browser `Buffer` shim (`globalThis.Buffer ??= Buffer`).

**Depends on.** `@stellar/stellar-sdk` (`/contract`), `buffer`. Nothing else in the repo (INV-15).

**Who uses it.** `server/` and `web/` (dependency rules in ARCHITECTURE.md). In M1 both still run on their own ports and mocks; wiring is unwinned's M2 work.

**Notes for workers.** Do not edit `line.ts` or `quake_registry.ts`: change the contract (ADR), then run `scripts/bindings`, which fails if the SDK's generated preamble changes shape. A new contract id alone needs no new bindings. A first `line.unlock` built through these clients can fail on the resource fee (standby-02l).
