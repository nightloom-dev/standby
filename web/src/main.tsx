// The production entry: the app on real ports.
// The server half is real today. The chain reads, the passkey wallet, the prover and the home
// store come from packages/chain, web/src/wallet, packages/zone-proof and an IndexedDB store, which
// are not wired in yet: until they are, those ports fail with UNAVAILABLE and the screens show an
// empty state, never a number.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { createHttpPorts } from "./http/index.ts";
import { type Ports, unavailable } from "./ports.ts";

const chain = unavailable("The contract bindings (packages/chain)");
const wallet = unavailable("The passkey wallet (web/src/wallet)");
const prover = unavailable("The browser prover (packages/zone-proof)");
const homeStore = unavailable("The home store on this device (IndexedDB)");

const ports: Ports = {
  ...createHttpPorts(),
  line: chain,
  payers: chain,
  ledger: chain,
  spends: chain,
  unlocks: chain,
  quake: chain,
  fxPrice: chain,
  zoneInputs: chain,
  // Nothing on-chain names an address, so every address is shown as itself.
  names: async () => ({}),
  linesOf: chain,
  wallet: { create: wallet, connect: wallet, signAndSubmit: wallet },
  home: { load: homeStore, save: homeStore },
  zone: { randomSalt: prover, commitHome: prover, inZone: prover, prove: prover },
};

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
createRoot(root).render(
  <StrictMode>
    <App ports={ports} />
  </StrictMode>,
);
