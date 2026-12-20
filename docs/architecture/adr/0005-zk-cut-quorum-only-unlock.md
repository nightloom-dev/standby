# ADR-0005: Quorum-Only `unlock` While Zero-Knowledge Zone Proof Is Deferred

- Status: accepted
- Date: 2026-12-20
- Author: Naezo

## Context

The Circom circuit (`circuits/zone`), on-chain Groth16 verifier (`zone-check::check`), and browser
prover (`packages/zone-proof`) were deferred to the post-testnet roadmap. The deployed testnet
contracts operate in quorum-only unlock mode:
- `line.unlock` does not read `Vk` and ignores the `proof` argument.
- `zone_inputs` performs only the `NotFound`, `NoHome`, and `NotConfirmed` checks and returns `[]`.
- `scripts/deploy-contracts` passes a zero verification key when `circuits/zone/build/vk.json` is absent.

Contract documentation previously described full Groth16 verification in `line.md` §3 and an
unimplemented 0.5° public grid fallback in `zone-proof.md` §7.

## Options

1. Document the active quorum-only behavior in `line.md`, `zone-proof.md`, and `config.md`.
2. Implement the 0.5° public grid fallback from `zone-proof.md` §7, requiring contract changes,
   redeployment, and re-seeding.
3. Leave the docs out of sync with the deployed contracts.

## Decision

Option 1 until the Groth16 zone proof is implemented (at which point a follow-up ADR and redeploy
with a real verification key will supersede this decision):
- `set_home` remains required (`NoHome`). The web app submits 32 zero bytes so home coordinates
  never leave the device (INV-8).
- The web app passes a zero `Proof` (64 / 128 / 64 zero bytes) to `unlock`; `BadProof` is never
  returned in quorum-only mode.
- `zone_inputs` returns `[]` after verifying line existence, home presence, and quake confirmation.
- The `line` constructor keeps its `vk` parameter; deployments store a zero key until ZK is enabled.
- `zone-proof.md` §7 remains documented as a non-ZK fallback design option.
- In `config.md`:
  - §1 notes that `packages/chain` bindings carry no contract IDs (a fresh deploy updates only
    `deployments/testnet.json`; `scripts/bindings` is only rerun when the contract ABI changes).
  - §2 documents `DEMO_PAYER_SECRETS` as used by `scripts/seed` (and `POST /api/demo/family`).

## Consequences

- Trade-off: the contract does not verify proximity between the epicenter and the recipient's home.
  Any confirmed quake satisfying magnitude, `since_ms`, and `max_age_secs` can unlock a line.
  The browser checks the radius locally before enabling unlock, and the README discloses this
  limitation transparently.
- Invariants: unchanged (INV-10 applies once Groth16 verification is enabled).
- Affected docs/modules: `docs/architecture/contracts/line.md` §3 & §6, `zone-proof.md` §7,
  `config.md` §1 & §2, and `web/src/zone.ts`.
