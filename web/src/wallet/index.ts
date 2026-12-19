// The passkey wallet: one smart account per passkey, no seed and no XLM.
// Reads go to /api/rpc and every write to /api/send (INV-3). The browser calls no other host.
import { Config, Networks } from "@stellar/stellar-sdk";
import type { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { IndexedDBStorage, SmartAccountKit } from "smart-account-kit";
import { SIGNATURE_LEDGERS } from "../ports.ts";
import { toWalletError, WalletError } from "./errors.ts";

export { WalletError, type WalletErrorCode } from "./errors.ts";

export type Wallet = { contractId: string; credentialId: string };

type Deployment = { smartAccount?: { accountWasmHash?: string; webauthnVerifier?: string } };

// deployments/testnet.json is bundled (config.md §1). A glob, not an import, so that the web
// still builds before the first deploy writes that file.
const deployments = import.meta.glob<Deployment>("../../../deployments/testnet.json", { eager: true, import: "default" });

let kit: SmartAccountKit | undefined;

function getKit(): SmartAccountKit {
  if (kit) return kit;
  const { accountWasmHash, webauthnVerifier } = Object.values(deployments)[0]?.smartAccount ?? {};
  if (!accountWasmHash || !webauthnVerifier) {
    throw new WalletError("FAILED", "deployments/testnet.json has no smartAccount ids");
  }
  // The kit builds its RPC clients without options, and the SDK refuses a plain-http URL
  // unless this is set. Only the local dev origin is http.
  if (location.protocol === "http:") Config.setAllowHttp(true);
  kit = new SmartAccountKit({
    // The SDK parses this with `new URL`, so it must be absolute.
    rpcUrl: new URL("/api/rpc", location.origin).href,
    networkPassphrase: Networks.TESTNET,
    accountWasmHash,
    webauthnVerifierAddress: webauthnVerifier,
    relayerUrl: "/api/send",
    rpName: "Standby",
    // A signed call can land only this long (about 10 min), so a payment whose answer got lost
    // knows when it can no longer land. The kit's own default is an hour.
    signatureExpirationLedgers: SIGNATURE_LEDGERS,
    storage: new IndexedDBStorage(),
    // ponytail: no indexer and no Horizon, so the browser calls only its own origin. The cost:
    // a wallet connects only in the browser that created it, and only while the RPC still
    // serves its creation transaction. Remove these two lines to lift both limits.
    indexerUrl: false,
    horizonUrl: false,
  });
  return kit;
}

/** Asks for a new passkey and deploys its smart account through /api/send. */
export async function createWallet(userName: string): Promise<Wallet> {
  try {
    const created = await getKit().createWallet("Standby", userName, { autoSubmit: true });
    if (!created.submitResult?.success) throw created.submitResult?.error ?? new Error("The wallet was not deployed");
    return { contractId: created.contractId, credentialId: created.credentialId };
  } catch (cause) {
    throw toWalletError(cause);
  }
}

/**
 * Connects the wallet of this browser. Without `prompt` it only restores the saved session and
 * shows no passkey prompt. Throws `NO_WALLET` when there is nothing to connect.
 */
export async function connectWallet(options: { prompt?: boolean } = {}): Promise<Wallet> {
  try {
    const connected = await getKit().connectWallet({ prompt: options.prompt });
    if (!connected) throw new WalletError("NO_WALLET", "No wallet session in this browser");
    return { contractId: connected.contractId, credentialId: connected.credentialId };
  } catch (cause) {
    throw toWalletError(cause);
  }
}

/** Signs the auth entries of a simulated contract call with the passkey and submits it through /api/send. */
export async function signAndSubmit<T>(transaction: AssembledTransaction<T>): Promise<{ hash: string }> {
  try {
    const result = await getKit().signAndSubmit(transaction);
    if (!result.success) throw result.error;
    return { hash: result.hash };
  } catch (cause) {
    throw toWalletError(cause);
  }
}
