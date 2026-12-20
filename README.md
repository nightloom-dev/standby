# Standby

A standing emergency line for families split across countries. Siblings abroad keep a permission, not a transfer: if a real earthquake hits near their mother's home, she can spend up to an agreed amount at once, drawn from all of their wallets in one Stellar transaction, at a local merchant QR. If nothing happens, the money never leaves their wallets.

**Live demo (Stellar testnet):** https://standby-nu.vercel.app

**Demo video (2:46):** https://youtu.be/dQj_2DV1MPE

## What does it do?

1. **Mom** creates a passkey wallet in one tap and marks her home. The coordinates stay on her phone.
2. **The siblings** (the demo family: Ana in Madrid, Luis in Toronto, Marta in London) each join the line with a passkey and a cap in their own currency. The contract converts EUR, CAD and GBP caps to USDC with the Reflector oracle.
3. **Two watchers** read the USGS and EMSC earthquake feeds. When both report the same M4.5+ event, each attests it to the `quake-registry` contract; at two matching attestations the registry confirms the quake.
4. **Mom's phone** checks that her home is inside the event's radius and sends `unlock`. The line opens for a fixed window.
5. **Mom pays** a pharmacy QR Ph. Standby gets a Gaian quote in PHP, she confirms with her passkey, and one `spend` pulls each sibling's fair share straight from their wallet, in one transaction.
6. **If the payout fails**, one `settle` returns each sibling's share.

## How does it use Stellar?

- **SAC `approve` / `transfer_from`.** A payer's `join` on the `line` contract approves the line for a capped USDC allowance on the USDC SAC (`CBIELTK6…DAMA`). One `spend` then moves each payer's share with `transfer_from` to the settlement account, all in one transaction (Day-1 check 4: [three transfers in one tx](https://stellar.expert/explorer/testnet/tx/982fc3a02b4e5d5a402be3bf1d0083b319dd762fde3c6724ce927e80722f3b33)).
- **Soroban contracts.**
  - `line`: [`CCQBQHLF…2P7T`](https://stellar.expert/explorer/testnet/contract/CCQBQHLFTE32QWRPZWHEH5HE6XWBUFLMQE3CP3R2DZAOP3YTSUNW2P7T), the shared spending line with caps, fair split and refunds.
  - `quake-registry`: [`CBGNB4PN…6FOX`](https://stellar.expert/explorer/testnet/contract/CBGNB4PN4WCGTMMUOZIJQ3FKHCOOCXKBJVMVNDSSDMF5TSX7ARXU6FOX), earthquakes attested by the USGS and EMSC watchers (threshold 2).
- **Unlock without a proof, for now.** On testnet `unlock` opens a line when the registry quorum (usgs + emsc) confirms the quake and ignores the proof argument; the Groth16 zone proof is later work and nothing here depends on it.
- **Reflector FX.** `join` and `preview` call `lastprice` on the Reflector testnet oracle ([`CCSSOHTB…NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W)) from inside the contract to turn EUR, CAD and GBP caps into USDC (Day-1 check 5).
- **Passkey smart accounts.** Wallets are OpenZeppelin `stellar-accounts` smart accounts signed by a passkey, through the WebAuthn verifier `CC7EKIHQ…OM3F` (Day-1 check 6a).
- **Channels fee sponsorship.** The server relays signed calls through Channels, so users hold no XLM.
- **Gaian on testnet USDC.** A spend pays the settlement account, which pays a Gaian sandbox order in testnet USDC (Day-1 check 1a).

## Run it locally

Node 22+, npm, and (for the contracts) Rust with Stellar CLI 30.0.1.

```bash
npm ci
cp .env.example .env              # fill in: what each variable is, docs/architecture/contracts/config.md
npm run dev -w server             # API on 127.0.0.1:8787
npm run dev -w web                # web on Vite, proxies /api to the server
scripts/verify                    # typecheck, tests, dependency rules, contracts
```

Contract ids come from `deployments/testnet.json`; nothing else is needed to talk to testnet.

## Trustless Work questions

- **Who is the customer?** Families with members working abroad who send money home to a place hit by earthquakes. The demo corridor is the Philippines (QR Ph payouts in PHP through Gaian).
- **Proof of pain.** Families already pay for emergencies from abroad, but the money comes late.
  - The Philippines received $41.6 billion in personal remittances in 2025, 8.5% of its GDP ([World Bank, WDI](https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=PH)).
  - After a disaster, extra remittances keep arriving for up to nine months and peak around the fourth month ([Vismara et al., 2025, preprint](https://arxiv.org/abs/2512.16373)). The first days, when a family needs medicine and repairs, get the least.
  - USGS recorded 702 earthquakes of magnitude 5 or more in and around the Philippines from 2016 to 2025, about 70 a year ([USGS catalogue count](https://earthquake.usgs.gov/fdsnws/event/1/count?starttime=2016-01-01&endtime=2026-01-01&minlatitude=4.5&maxlatitude=21.5&minlongitude=116&maxlongitude=127&minmagnitude=5)).
- **A working transaction end to end.** From the recorded live run on production (20 Dec 2026): mom's [spend](https://stellar.expert/explorer/testnet/tx/ee84cf2ef6be927bf750c14f9dad6d0107e0d98815bd3a0765b69dd3d9f5abce) draws 1.8086311 USDC from three siblings in one transaction (three transfers), and the settlement account's [payment to Gaian](https://stellar.expert/explorer/testnet/tx/1948e0184d1745aaef02c9ca53e7fd4934728363578385c2424e5b34ab81d6d5) follows ten seconds later. Gaian's sandbox accepted the payment and left the QR Ph order "processing", so the last step, the settle that marks the spend Paid, did not run in that session (see Honest notes).
- **Revenue hypothesis.** Free for families. 0.5% of each payout. Later: NGOs pre-arrange disaster cash for many recipients on the same contract.
- **First user.** None yet. The first families we plan to ask are our own contacts with relatives in the Philippines.

## Honest notes

- The settlement account holds USDC for seconds: `spend` pays it, and it pays Gaian's order in the same flow.
- We run both watchers in the demo. EMSC sometimes republishes a USGS event (field `auth: "NEIC"`), so the two feeds are not always independent.
- `unlock` does not check a zero-knowledge proof today: the registry quorum and the line's rule open it. The zone proof is in the Roadmap.
- A **REPLAY** label on screen marks a real past event replayed on testnet, not a live one.
- The live run pays a synthetic QR Ph merchant (a P2M QR built to the QR Ph spec) in Gaian's sandbox: the quote is in PHP. Gaian's sandbox pays no real merchant, and its QR Ph orders stay "processing": our recorded run stops there. The settle needs the page that placed the order to poll Gaian until it completes; a server-side poller for that is on the Roadmap.
- Refunds after a failed payout come from the settlement account's float: Gaian keeps the USDC after a failed payout (Day-1 check 1c).

## Roadmap

- Zone proof: a Groth16 proof (BN254 host functions) that mom's home is within the radius, so `unlock` checks it on-chain without the coordinates.
- Watchers run by independent parties, more feeds than two.
- A server-side poller that settles a spend once Gaian completes its order, so the payout finishes even if the page that placed it is closed.
- More corridors from Gaian's markets, and other disaster types.
- NGO mode: one pool, many recipients, the same contract.

## For contributors

- What it must do: [docs/spec/SPEC.md](docs/spec/SPEC.md)
- Where every file lives: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md)
- Who builds what: [docs/TASKS.md](docs/TASKS.md)
- Agents (Longhaul): start with `scripts/hydrate lead`, rules in [AGENTS.md](AGENTS.md); the Done gate is `scripts/verify`

MIT licence, see [LICENSE](LICENSE).
