# Invariants

Each invariant below is backed by an automated check parsed and validated by `scripts/verify`.
Line format: `- **INV-N** <rule>. check: <check>`, where `<check>` is `verify:<name>` (built into
`scripts/verify`), `depcruise:<rule>` (rule name in `.dependency-cruiser.cjs`), `test:<path>` (a
test or check script), or `deny:<file>`.

## Product (SPEC §8)

- **INV-1** Testnet only: the testnet passphrase and RPC, the Gaian sandbox host; production network names and hosts appear only in `docs/spec`. check: test:scripts/invariants
- **INV-2** No keys in the repo or in `VITE_*`: no secret seeds, private keys, tokens or secret-named env values in tracked files, none in `web/dist`. check: test:scripts/invariants (and scripts/scan-bundle.mjs, gitleaks step)
- **INV-3** Browser RPC goes through `/api/rpc` (read and simulate methods only); `/api/send` forwards only allow-listed calls. check: test:server/src/rpc-proxy/index.test.ts (and server/src/relay/allow.test.ts)
- **INV-4** Free tiers only: every dependency is approved by an ADR. check: verify:deps-allowlist
- **INV-5** Port 3000 is never used, no `vercel dev`. check: test:scripts/invariants
- **INV-7** Fixtures live under `**/fixtures/` and production code never imports them. check: depcruise:no-fixtures-in-prod
- **INV-9** The settlement key signs only a Gaian XDR it has checked (destination, asset, amount, memo, source, network). check: test:server/src/payout/xdr.test.ts

Not listed with a machine check yet (defined in SPEC §8 and enforced via review or end-to-end tests):
INV-6 (English everywhere across code, docs, UI, and commits), INV-8 (home coordinates never leave the device; verified by network checks in `e2e/ac-13.spec.ts`), and INV-10 (when Groth16 zone proofs are enabled, the contract builds public inputs from storage).

## Architecture (`ARCHITECTURE.md`, dependency rules)

- **INV-11** No circular imports. check: depcruise:no-circular
- **INV-12** `web/` meets the rest of the repo only through `packages/*`. check: depcruise:web-imports-only-packages
- **INV-13** `server/` and `api/` import only `packages/api` and `packages/chain`. check: depcruise:server-imports-only-api-and-chain
- **INV-14** Nothing imports `web/`. check: depcruise:nothing-imports-web
- **INV-15** Each package under `packages/` imports nothing else in the repo. check: depcruise:packages-import-nothing-in-the-repo
- **INV-16** The pure core `server/src/quake` imports no adapter. check: depcruise:server-core-imports-no-adapter
