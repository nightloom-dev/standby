# Standby

Siblings abroad keep a standing permission, not a transfer. If a real earthquake hits near their mother's home, she can spend up to an agreed amount at once, drawn from all of their wallets in one Stellar transaction, at a local merchant QR. If nothing happens, the money never leaves their wallets.

Refunds: if Gaian closes an order before our payment reaches it, each payer gets their held share back. If the payout fails after Gaian received our payment, Gaian keeps that USDC, so Standby advances the refund from its settlement account.

Status: in development, Stellar testnet only.

- What it must do: [docs/spec/SPEC.md](docs/spec/SPEC.md)
- Where every file lives: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md)
- Who builds what: [docs/TASKS.md](docs/TASKS.md)
- Agents (Longhaul): start with `scripts/hydrate lead`, rules in [AGENTS.md](AGENTS.md); the Done gate is `scripts/verify`
