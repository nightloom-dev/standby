# How does Standby use Stellar?

Everything below runs on Stellar testnet today. Contract ids are in `deployments/testnet.json`.

- **SAC `approve` / `transfer_from`.** A payer's `join` on the `line` contract approves the line for a capped USDC allowance on the USDC SAC (`CBIELTK6…DAMA`). One `spend` then moves each payer's share with `transfer_from` to the settlement account, all in one transaction (Day-1 check 4: [three transfers in one tx](https://stellar.expert/explorer/testnet/tx/982fc3a02b4e5d5a402be3bf1d0083b319dd762fde3c6724ce927e80722f3b33)).
- **Soroban contracts.**
  - `line`: [`CBW4YZYJ…4CQL`](https://stellar.expert/explorer/testnet/contract/CBW4YZYJWARFL6KBDGCL64KIEMIIRVXXLE5HWVXF5OGNIHLCRE5M4CQL), the shared spending line with caps, fair split and refunds.
  - `quake-registry`: [`CBEB7RCJ…LI35`](https://stellar.expert/explorer/testnet/contract/CBEB7RCJ636AURMIDVFPJ5SIZ73FURXAYCQNFJ3Q3LJ443X6GKTTLI35), earthquakes attested by the USGS and EMSC watchers (threshold 2).
- **Unlock without a proof, for now.** On testnet `unlock` opens a line when the registry quorum (usgs + emsc) confirms the quake and ignores the proof argument; the Groth16 zone proof is later work and nothing here depends on it.
- **Reflector FX.** `join` and `preview` call `lastprice` on the Reflector testnet oracle ([`CCSSOHTB…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W)) from inside the contract to turn EUR, CAD and GBP caps into USDC (Day-1 check 5).
- **Passkey smart accounts.** Wallets are OpenZeppelin `stellar-accounts` smart accounts signed by a passkey, through the WebAuthn verifier `CC7EKIHQ…OM3F` (Day-1 check 6a).
- **Channels fee sponsorship.** The server relays signed calls through Channels, so users hold no XLM.
- **Gaian on testnet USDC.** A spend pays the settlement account, which pays a Gaian sandbox order in testnet USDC (Day-1 check 1a).
