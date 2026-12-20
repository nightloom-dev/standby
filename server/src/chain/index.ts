// The server's chain adapters: the pay flow's ChainPort and the watchers' QuakeChain on the
// packages/chain bindings. Straight to STELLAR_RPC_URL, never through the /api/rpc allow-list.
import { Address, contract, Keypair, Networks, nativeToScVal, rpc, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
// Relative path, not the package name: see server/src/index.ts.
import { line, quakeRegistry } from "../../../packages/chain/src/index.ts";
import type { DemoChain } from "../demo/index.ts";
import type { ChainPort, ChainShare, PreviewError, SettlementKey, TransactionEvents } from "../payout/index.ts";
import type { QuakeChain, QuakeStatus } from "../watch/index.ts";

const NETWORK = Networks.TESTNET;
// getLedgerEntries takes at most 200 keys.
const KEYS_PER_CALL = 200;
// The oldest ledger moves while we ask: start a little inside the retention window.
const RETENTION_MARGIN = 20;

/** Every contract event the RPC still serves (about 7 days) that matches the filter, oldest first. */
async function allEvents(server: rpc.Server, contractId: string, name: string): Promise<rpc.Api.EventResponse[]> {
  const filters: rpc.Api.EventFilter[] = [{ type: "contract", contractIds: [contractId], topics: [[xdr.ScVal.scvSymbol(name).toXdr("base64"), "*"]] }];
  const { oldestLedger } = await server.getHealth();
  let page = await server.getEvents({ startLedger: oldestLedger + RETENTION_MARGIN, filters, limit: 1000 });
  const events = [...page.events];
  // One call scans 10 000 ledgers at most. The cursor's high 32 bits are the ledger it reached.
  for (let last = ""; page.cursor !== last && BigInt(page.cursor.split("-")[0]!) >> 32n < BigInt(page.latestLedger); ) {
    last = page.cursor;
    page = await server.getEvents({ cursor: page.cursor, filters, limit: 1000 });
    events.push(...page.events);
  }
  return events;
}

/** The contract error of a simulation that the contract refused, by name; null when it succeeded. */
function contractError(tx: contract.AssembledTransaction<unknown>, errors: Record<number, { message: string }>): string | null {
  const simulation = tx.simulation;
  if (!simulation || !rpc.Api.isSimulationError(simulation)) return null;
  const name = errors[Number(/Error\(Contract, #(\d+)\)/.exec(simulation.error)?.[1])]?.message;
  if (!name) throw new Error(`Simulation failed: ${simulation.error}`);
  return name;
}

/** The value of a successful simulation of a function that returns `Result<T>`. */
const unwrap = <T>(tx: contract.AssembledTransaction<contract.Result<T>>): T => tx.result.unwrap();

async function submit(tx: contract.AssembledTransaction<unknown>): Promise<string> {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash;
  if (sent.getTransactionResponse?.status !== "SUCCESS" || !hash) throw new Error(`Transaction ${hash ?? "(not sent)"} did not succeed`);
  return hash;
}

/** The ledger key of a contract's persistent `Name(arg)` storage entry. */
const persistentKey = (contractId: string, name: string, arg: string): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), nativeToScVal(arg, { type: "string" })]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

const share = ({ payer, amount, fair }: line.Share): ChainShare => ({ payer, amount, fair });

/** The `spent` and `transfer` events among one transaction's contract events. */
export function decodeEvents(events: xdr.ContractEvent[]): Pick<TransactionEvents, "spent" | "transfers"> {
  const found: Pick<TransactionEvents, "spent" | "transfers"> = { spent: [], transfers: [] };
  for (const { contractId, body } of events) {
    if (!contractId) continue;
    const id = StrKey.encodeContract(contractId.value);
    const [name, first, second] = body.v0.topics.map((topic) => scValToNative(topic));
    const data = scValToNative(body.v0.data);
    if (name === "spent" && data?.spend_id !== undefined) {
      found.spent.push({ contractId: id, spendId: data.spend_id, orderRef: data.order_ref, shares: data.shares.map(share) });
    } else if (name === "transfer" && typeof first === "string" && typeof second === "string") {
      // A SEP-41 transfer's data is the amount, or a map with it when the destination is muxed.
      found.transfers.push({ contractId: id, from: first, to: second, amount: typeof data === "bigint" ? data : data.amount });
    }
  }
  return found;
}

export type LineChainConfig = {
  server: rpc.Server;
  rpcUrl: string;
  line: string;
  /** Sources the settle transaction and pays its fee; never the settlement account (chain port, `settle`). */
  source: Keypair | null;
  settlement: string;
  key: SettlementKey;
};

export function createLineChain({ server, rpcUrl, line: contractId, source, settlement, key }: LineChainConfig): ChainPort {
  const options = { contractId, rpcUrl, server, networkPassphrase: NETWORK };
  const client = new line.Client(options);

  return {
    async preview(lineId, amount) {
      const tx = await client.preview({ line_id: lineId, amount });
      const error = contractError(tx, line.Errors);
      if (error) return { ok: false, error: error as PreviewError };
      return { ok: true, shares: unwrap(tx).map(share) };
    },

    async transactionEvents(txHash) {
      const tx = await server.getTransaction(txHash);
      if (tx.status !== "SUCCESS") return { status: tx.status, spent: [], transfers: [] };
      return { status: "SUCCESS", ...decodeEvents(tx.events.contractEventsXdr.flat()) };
    },

    // The contract keeps `Order(order_ref)` = the first spend of the order (line.md §8): one read,
    // and it outlives the RPC's event window.
    async spendByOrderRef(orderRef) {
      const { entries } = await server.getLedgerEntries(persistentKey(contractId, "Order", orderRef));
      const val = entries[0]?.val;
      return val?.type === "contractData" ? (scValToNative(val.value.val) as number) : null;
    },

    async spendStatus(spendId) {
      const tx = await client.spend_of({ spend_id: spendId });
      if (contractError(tx, line.Errors) === "NotFound") return null;
      const names = ["Pending", "Paid", "Refunded"] as const;
      return names[unwrap(tx).status]!;
    },

    async settle(spendId, paid) {
      if (!source) throw new Error("WATCHER_USGS_SECRET is not set: nothing can source the settle transaction");
      const writer = new line.Client({ ...options, publicKey: source.publicKey(), ...contract.basicNodeSigner(source, NETWORK) });
      const tx = await writer.settle({ spend_id: spendId, paid });
      const error = contractError(tx, line.Errors);
      if (error === "NotFound" || error === "AlreadySettled") return { ok: false, error };
      if (error) throw new Error(`line.settle answered ${error}`);
      await tx.signAuthEntries({ address: settlement, signAuthEntry: key.authorize(settlement, contractId, "settle") });
      // Again, now with the signature: the first simulation did not pay for verifying it.
      await tx.simulate();
      return { ok: true, txHash: await submit(tx) };
    },

    async settleTxHash(spendId) {
      const settled = (await allEvents(server, contractId, "settled")).find((event) => scValToNative(event.value).spend_id === spendId);
      return settled?.txHash ?? null;
    },
  };
}

export type QuakeChainConfig = {
  server: rpc.Server;
  rpcUrl: string;
  registry: string;
  /** Per feed: the watcher that signs its attestations; null when the secret is unset or not that watcher's. */
  watchers: { usgs: Keypair | null; emsc: Keypair | null };
};

export function createQuakeChain({ server, rpcUrl, registry, watchers }: QuakeChainConfig): QuakeChain {
  return {
    // The storage entries are read directly (quake-registry.md §8): a week of quakes takes two
    // calls, where `get` and `readings` would take two simulations per quake.
    async status(quakeIds) {
      const keys = quakeIds.flatMap((id) => [persistentKey(registry, "Readings", id), persistentKey(registry, "Quake", id)]);
      const status = new Map<string, QuakeStatus>();
      for (let at = 0; at < keys.length; at += KEYS_PER_CALL) {
        const { entries } = await server.getLedgerEntries(...keys.slice(at, at + KEYS_PER_CALL));
        for (const { val } of entries) {
          if (val.type !== "contractData") continue;
          const [name, quakeId] = scValToNative(val.value.key) as [string, string];
          const stored = status.get(quakeId) ?? { attested: [], confirmed: false, txHash: null };
          if (name === "Quake") stored.confirmed = true;
          else stored.attested = (scValToNative(val.value.val) as { feed: "usgs" | "emsc" }[]).map((reading) => reading.feed);
          status.set(quakeId, stored);
        }
      }
      if ([...status.values()].some((stored) => stored.confirmed)) {
        for (const event of await allEvents(server, registry, "confirmed")) {
          const stored = status.get(scValToNative(event.topic[1]!));
          if (stored?.confirmed) stored.txHash = event.txHash;
        }
      }
      return status;
    },

    async attest(reading) {
      const watcher = watchers[reading.feed];
      if (!watcher) throw new Error(`The ${reading.feed} watcher's secret is not set or is not its key`);
      const client = new quakeRegistry.Client({
        contractId: registry,
        rpcUrl,
        server,
        networkPassphrase: NETWORK,
        publicKey: watcher.publicKey(),
        ...contract.basicNodeSigner(watcher, NETWORK),
      });
      const tx = await client.attest({ watcher: watcher.publicKey(), reading: { ...reading, time_ms: BigInt(reading.time_ms) } });
      const error = contractError(tx, quakeRegistry.Errors);
      if (error) throw new Error(`quake-registry refused the reading: ${error}`);
      return submit(tx);
    },
  };
}

/** A watcher secret as a key, if it is the key of `account` (config.md §1); else null. Never logs it. */
export function watcherKey(secret: string | undefined, account: string | null): Keypair | null {
  try {
    const key = secret ? Keypair.fromSecret(secret) : null;
    return key?.publicKey() === account ? key : null;
  } catch {
    return null; // the SDK's error is dropped on purpose
  }
}

/** `usdc.balance(account)` in stroops, as a decimal string (Health.settlementUsdc). */
export async function usdcBalance(server: rpc.Server, rpcUrl: string, usdcSac: string, account: string): Promise<string> {
  const tx = await contract.AssembledTransaction.build<bigint>({
    contractId: usdcSac,
    method: "balance",
    args: [new Address(account).toScVal()],
    rpcUrl,
    server,
    networkPassphrase: NETWORK,
    parseResultXdr: (value) => scValToNative(value),
  });
  return String(tx.result);
}

const DAY_S = 86_400;
/** Cap per judge demo line (15 USDC ≈ ₱950): enough for several test payments without draining the shared pool. */
const DEMO_LIMIT = 15n * 10_000_000n;
/** Shared USDC allowance refreshed on join (matches scripts/seed). */
const DEMO_ALLOWANCE = 30n * 10_000_000n;
/** ~29 days of 5 s ledgers, inside the SAC's max entry TTL. */
const DEMO_ALLOWANCE_LEDGERS = 500_000;
const DEMO_FAMILY = [
  { weight_bps: 5000, cap: { currency: "EUR", amount: 100n * 10_000_000n } },
  { weight_bps: 3000, cap: { currency: "CAD", amount: 150n * 10_000_000n } },
  { weight_bps: 2000, cap: { currency: "GBP", amount: 80n * 10_000_000n } },
] as const;

/** Parses DEMO_PAYER_SECRETS (three comma-separated seeds); null when unset or invalid. Never logs seeds. */
export function demoPayerKeys(raw: string | undefined): [Keypair, Keypair, Keypair] | null {
  if (!raw) return null;
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length !== 3) return null;
  try {
    const keys = parts.map((seed) => Keypair.fromSecret(seed));
    return [keys[0]!, keys[1]!, keys[2]!];
  } catch {
    return null;
  }
}

export type DemoChainConfig = {
  server: rpc.Server;
  rpcUrl: string;
  line: string;
  payers: [Keypair, Keypair, Keypair];
};

/** Re-simulates and retries once on a transient ledger/sequence failure (e.g. concurrent clicks or TTL window). */
async function sendWithRetry<T>(build: () => Promise<contract.AssembledTransaction<T>>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tx = await build();
    const refused = contractError(tx, line.Errors);
    if (refused) throw new Error(`line refused the call: ${refused}`);
    try {
      const sent = await tx.signAndSend();
      if (sent.getTransactionResponse?.status !== "SUCCESS") {
        throw new Error(`Transaction ${sent.sendTransactionResponse?.hash ?? "(not sent)"} did not succeed`);
      }
      return sent.result;
    } catch (cause) {
      lastError = cause;
    }
  }
  throw lastError;
}

export function createDemoChain({ server, rpcUrl, line: contractId, payers }: DemoChainConfig): DemoChain {
  const options = { contractId, rpcUrl, server, networkPassphrase: NETWORK };
  const reader = new line.Client(options);
  const writer = (key: Keypair) =>
    new line.Client({ ...options, publicKey: key.publicKey(), ...contract.basicNodeSigner(key, NETWORK) });

  return {
    async linesOf(recipient) {
      return (await allEvents(server, contractId, "line_created"))
        .filter((event) => scValToNative(event.value).recipient === recipient)
        .map((event) => Number(scValToNative(event.topic[1]!)));
    },

    async payerCount(lineId) {
      const tx = await reader.line({ line_id: lineId });
      const error = contractError(tx, line.Errors);
      if (error) throw new Error(`line.line answered ${error}`);
      return unwrap(tx).payers.length;
    },

    async createReplayLine(recipient, nowMs) {
      const owner = payers[0];
      const rule: line.Rule = {
        min_mag_x10: 45,
        radius_km: 100,
        open_secs: BigInt(2 * DAY_S),
        since_ms: BigInt(nowMs - 7 * DAY_S * 1000),
        max_age_secs: BigInt(7 * DAY_S),
      };
      return sendWithRetry(() =>
        writer(owner).create_line({ owner: owner.publicKey(), recipient, rule, limit: DEMO_LIMIT }),
      );
    },

    async joinDemoPayers(lineId) {
      const { sequence } = await server.getLatestLedger();
      const liveUntil = sequence + DEMO_ALLOWANCE_LEDGERS;
      for (const [index, payer] of payers.entries()) {
        const terms = DEMO_FAMILY[index]!;
        const result = await sendWithRetry(() =>
          writer(payer).join({
            line_id: lineId,
            payer: payer.publicKey(),
            weight_bps: terms.weight_bps,
            cap: terms.cap,
            allowance: DEMO_ALLOWANCE,
            live_until_ledger: liveUntil,
          }),
        );
        if (result.isErr()) throw new Error(`line.join refused: ${result.unwrapErr().message}`);
      }
    },
  };
}
