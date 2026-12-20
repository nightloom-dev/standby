// The production entry: the app on real ports.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { createChainPorts } from "./chain/index.ts";
import { homeStore } from "./home.ts";
import { createHttpPorts } from "./http/index.ts";
import { PortError, type Ports, unavailable, type Wallet } from "./ports.ts";
import { connectWallet, createWallet, signAndSubmit, WalletError } from "./wallet/index.ts";
import { deviceZone } from "./zone.ts";

type Deployment = { line?: string; quakeRegistry?: string; usdcSac?: string; reflectorFx?: string };

// deployments/testnet.json is bundled (config.md §1), by a glob so that the web builds without it.
const deployments = import.meta.glob<Deployment>("../../deployments/testnet.json", { eager: true, import: "default" });

/** A WalletError is a PortError with the same code. */
async function passkey<T>(action: Promise<T>): Promise<T> {
  try {
    return await action;
  } catch (cause) {
    if (cause instanceof WalletError) throw new PortError(cause.code, cause.message);
    throw cause;
  }
}

const address = async (action: Promise<{ contractId: string }>): Promise<Wallet> => ({ address: (await passkey(action)).contractId });

function chainPorts(): Omit<Ports, keyof ReturnType<typeof createHttpPorts> | "names" | "home" | "zone"> {
  const connect: Ports["wallet"]["connect"] = (options) => address(connectWallet(options));
  const wallet = { create: (name: string) => address(createWallet(name)), connect };
  const { line, quakeRegistry, usdcSac, reflectorFx } = Object.values(deployments)[0] ?? {};
  if (!line || !quakeRegistry || !usdcSac || !reflectorFx) {
    const chain = unavailable("The deployment (deployments/testnet.json)");
    return {
      line: chain,
      payers: chain,
      ledger: chain,
      spends: chain,
      unlocks: chain,
      quake: chain,
      fxPrice: chain,
      zoneInputs: chain,
      linesOf: chain,
      wallet: { ...wallet, signAndSubmit: chain },
    };
  }
  const { signAndSubmit: submit, ...reads } = createChainPorts({
    rpcUrl: new URL("/api/rpc", location.origin).href,
    line,
    quakeRegistry,
    usdcSac,
    reflectorFx,
    sign: (transaction) => passkey(signAndSubmit(transaction)),
    signer: async () => (await connect()).address,
  });
  return { ...reads, wallet: { ...wallet, signAndSubmit: submit } };
}

const ports: Ports = {
  ...createHttpPorts(),
  ...chainPorts(),
  // Nothing on-chain names an address, so every address is shown as itself.
  names: async () => ({}),
  home: homeStore,
  zone: deviceZone,
};

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
createRoot(root).render(
  <StrictMode>
    <App ports={ports} />
  </StrictMode>,
);
