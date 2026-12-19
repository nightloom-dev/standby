# Invariants

A rule gets here only with a machine check. Line format (parsed by `scripts/verify`):
`- **INV-N** <rule>. check: <check>`, where the check is `verify:<name>` (built into scripts/verify),
`depcruise:<rule>` (rule name in .dependency-cruiser.cjs), `test:<path>` (a test or check script that
a verify step runs), `deny:<file>`. A rule without a check makes `verify` red.
INV-1..INV-10 keep their SPEC §8 ids; INV-11 and up are Longhaul process and architecture rules.

## Product (SPEC §8)

- **INV-1** Testnet only: the testnet passphrase and RPC, the Gaian sandbox host; the other network's names and hosts appear only in docs/spec. check: test:scripts/invariants
- **INV-2** No keys in the repo or in `VITE_*`: no secret seeds, private keys, tokens or secret-named env values in tracked files, none in `web/dist`. check: test:scripts/invariants (and scripts/scan-bundle.mjs, gitleaks step)
- **INV-3** Browser RPC goes through `/api/rpc` (read and simulate methods only); `/api/send` forwards only allow-listed calls. check: test:server/src/rpc-proxy/index.test.ts (and server/src/relay/allow.test.ts)
- **INV-4** Free tiers only: every dependency is approved by an ADR. check: verify:deps-allowlist
- **INV-5** Port 3000 is never used, no `vercel dev`. check: test:scripts/invariants
- **INV-7** Fixtures live under `**/fixtures/` and production code never imports them. check: depcruise:no-fixtures-in-prod
- **INV-9** The settlement key signs only a Gaian XDR it has checked (destination, asset, amount, memo, source, network). check: test:server/src/payout/xdr.test.ts

Not listed until they have a check (they stay in SPEC §8, the reviewer checks them):
INV-6 (English everywhere: review), INV-8 (coordinates never leave the device: AC-03 e2e, U8),
INV-10 (the contract builds Groth16 public inputs from storage: `cargo test` in `contracts/line`, N4/N6).
When the test exists, the owner's lead adds the line with its `test:` path.

## Architecture (ARCHITECTURE.md, dependency rules)

- **INV-11** No circular imports. check: depcruise:no-circular
- **INV-12** `web/` meets the rest of the repo only through `packages/*`. check: depcruise:web-imports-only-packages
- **INV-13** `server/` and `api/` import only `packages/api` and `packages/chain`. check: depcruise:server-imports-only-api-and-chain
- **INV-14** Nothing imports `web/`. check: depcruise:nothing-imports-web
- **INV-15** Each package under `packages/` imports nothing else in the repo. check: depcruise:packages-import-nothing-in-the-repo
- **INV-16** The pure core `server/src/quake` imports no adapter. check: depcruise:server-core-imports-no-adapter

## Process (Longhaul)

- **INV-17** A worker branch does not change paths of the other machine's modules (OWNERS). check: verify:owners
- **INV-18** A worker branch does not change SPEC, ACCEPTANCE, verify, ADR, deps.allow, contracts (`docs/architecture/contracts/`, `packages/api/src/`), CI. check: verify:protected-paths
- **INV-19** Every dependency in package.json and Cargo.toml files is in deps.allow with an existing ADR. check: verify:deps-allowlist
- **INV-20** AGENTS.md ≤150 lines, docs within their character limits. check: verify:size-limits
- **INV-21** The vitest test count does not drop against main. check: verify:test-count
