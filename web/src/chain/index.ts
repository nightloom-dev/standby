// The chain half of the ports on the packages/chain bindings: reads and simulations through
// /api/rpc, writes signed by the passkey wallet (INV-3).
import { line, quakeRegistry } from "@standby/chain";
import { Buffer } from "buffer";
import { Address, Config, contract, Networks, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type LineCall, PortError, type PortErrorCode, type Ports, SIGNATURE_LEDGERS, type Spend, type Submitted, type ZoneProof } from "../ports.ts";

export type ChainConfig = {
  /** Absolute URL of /api/rpc. */
  rpcUrl: string;
  line: string;
  quakeRegistry: string;
  usdcSac: string;
  reflectorFx: string;
  /** web/src/wallet `signAndSubmit`. */
  sign(transaction: contract.AssembledTransaction<unknown>): Promise<{ hash: string }>;
  /** The connected wallet's address. */
  signer(): Promise<string>;
};

export type ChainPorts = Pick<
  Ports,
  "line" | "payers" | "ledger" | "spends" | "unlocks" | "quake" | "fxPrice" | "zoneInputs" | "linesOf"
> & { signAndSubmit: Ports["wallet"]["signAndSubmit"] };

const STATUS = ["pending", "paid", "refunded"] as const;
// The oldest ledger moves while we ask: start a little inside the retention window.
const RETENTION_MARGIN = 20;

/** The value of a simulation; a refusal by the line contract becomes its name (line.md §6). */
export function read<T>(tx: contract.AssembledTransaction<T>): T {
  const simulation = tx.simulation;
  if (simulation && rpc.Api.isSimulationError(simulation)) {
    const number = Number(/Error\(Contract, #(\d+)\)/.exec(simulation.error)?.[1]);
    const name = (line.Errors as Record<number, { message: string }>)[number]?.message;
    throw new PortError((name ?? "UPSTREAM") as PortErrorCode, simulation.error);
  }
  return tx.result;
}

const unwrap = <T>(tx: contract.AssembledTransaction<contract.Result<T>>): T => read(tx).unwrap();

export function createChainPorts(config: ChainConfig): ChainPorts {
  const { rpcUrl } = config;
  // Only the local dev origin is http.
  const allowHttp = rpcUrl.startsWith("http:");
  if (allowHttp) Config.setAllowHttp(true);
  const server = new rpc.Server(rpcUrl, { allowHttp });
  const options = { rpcUrl, server, networkPassphrase: Networks.TESTNET, allowHttp };
  const client = new line.Client({ ...options, contractId: config.line });
  const registry = new quakeRegistry.Client({ ...options, contractId: config.quakeRegistry });

  /** A read of a contract without bindings (the SAC, Reflector). */
  const view = async (contractId: string, method: string, args: xdr.ScVal[]) =>
    read(
      await contract.AssembledTransaction.build<unknown>({
        ...options,
        contractId,
        method,
        args,
        parseResultXdr: (value) => scValToNative(value),
      }),
    );

  // jscpd:ignore-start — same getEvents paging as server/src/chain; INV-12/13 allow sharing only via
  // packages/*, packages/chain is naezo's; move there after M2 (standby-6pm).
  // ponytail: history is the RPC's event window (about 7 days); older spends, unlocks and lines
  // are not listed. An indexer lifts that.
  async function events(name: string, lineId?: number): Promise<rpc.Api.EventResponse[]> {
    const topic = lineId === undefined ? "*" : nativeToScVal(lineId, { type: "u32" }).toXdr("base64");
    const filters: rpc.Api.EventFilter[] = [
      { type: "contract", contractIds: [config.line], topics: [[xdr.ScVal.scvSymbol(name).toXdr("base64"), topic]] },
    ];
    const { oldestLedger } = await server.getHealth();
    let page = await server.getEvents({ startLedger: oldestLedger + RETENTION_MARGIN, filters, limit: 1000 });
    const found = [...page.events];
    // One call scans 10 000 ledgers at most. The cursor's high 32 bits are the ledger it reached.
    for (let last = ""; page.cursor !== last && BigInt(page.cursor.split("-")[0]!) >> 32n < BigInt(page.latestLedger); ) {
      last = page.cursor;
      page = await server.getEvents({ cursor: page.cursor, filters, limit: 1000 });
      found.push(...page.events);
    }
    return found;
  }
  // jscpd:ignore-end

  const lineView = async (lineId: number) => unwrap(await client.line({ line_id: lineId }));

  /** The `u32` a submitted `create_line` or `spend` returned. */
  async function returned(hash: string): Promise<number> {
    const tx = await server.pollTransaction(hash);
    if (tx.status !== "SUCCESS" || !tx.returnValue) throw new PortError("FAILED", `Transaction ${hash} did not succeed`);
    return Number(scValToNative(tx.returnValue));
  }

  async function build(call: LineCall): Promise<contract.AssembledTransaction<unknown>> {
    const wallet = await config.signer();
    switch (call.fn) {
      case "create_line":
        return client.create_line({
          owner: wallet,
          recipient: call.recipient,
          rule: {
            min_mag_x10: call.rule.minMagX10,
            radius_km: call.rule.radiusKm,
            open_secs: BigInt(call.rule.openSecs),
            since_ms: BigInt(call.rule.sinceMs),
            max_age_secs: BigInt(call.rule.maxAgeSecs),
          },
          limit: BigInt(call.limit),
        });
      case "join":
        return client.join({
          line_id: call.lineId,
          payer: wallet,
          weight_bps: call.weightBps,
          cap: { currency: call.cap.currency, amount: BigInt(call.cap.amount) },
          allowance: BigInt(call.allowance),
          live_until_ledger: call.liveUntilLedger,
        });
      case "set_home":
        return client.set_home({ line_id: call.lineId, commitment: Buffer.from(call.commitment) });
      case "unlock":
        return client.unlock({ line_id: call.lineId, quake_id: call.quakeId, proof: proofArg(call.proof) });
      case "spend":
        return client.spend({ line_id: call.lineId, amount: BigInt(call.amount), order_ref: call.orderRef });
    }
  }

  return {
    async line(lineId) {
      const found = await lineView(lineId);
      return {
        lineId: found.line_id,
        owner: found.owner,
        recipient: found.recipient,
        rule: {
          minMagX10: found.rule.min_mag_x10,
          radiusKm: found.rule.radius_km,
          openSecs: Number(found.rule.open_secs),
          sinceMs: Number(found.rule.since_ms),
          maxAgeSecs: Number(found.rule.max_age_secs),
        },
        limit: String(found.limit),
        used: String(found.used),
        // The binding says Buffer; SDK 17.5 hands back a plain Uint8Array.
        home: found.home ? Buffer.from(found.home).toString("hex") : null,
        createdMs: Number(found.created_ms),
        openUntil: Number(found.open_until),
      };
    },

    async payers(lineId) {
      const { payers } = await lineView(lineId);
      const owner = new Address(config.line).toScVal();
      return Promise.all(
        payers.map(async ({ payer, weight_bps, cap }) => {
          const address = new Address(payer).toScVal();
          const [allowance, balance] = await Promise.all([
            view(config.usdcSac, "allowance", [address, owner]),
            view(config.usdcSac, "balance", [address]),
          ]);
          return {
            payer,
            weightBps: weight_bps,
            cap: { currency: cap.currency, amount: String(cap.amount) },
            allowance: String(allowance),
            balance: String(balance),
          };
        }),
      );
    },

    async ledger(lineId) {
      const entries = unwrap(await client.ledger({ line_id: lineId }));
      return entries.map(({ payer, drawn, delta }) => ({ payer, drawn: String(drawn), delta: String(delta) }));
    },

    async spends(lineId) {
      return Promise.all(
        (await events("spent", lineId)).map(async (event): Promise<Spend> => {
          const spendId = Number(scValToNative(event.value).spend_id);
          const spend = unwrap(await client.spend_of({ spend_id: spendId }));
          return {
            spendId,
            lineId,
            amount: String(spend.amount),
            orderRef: spend.order_ref,
            shares: spend.shares.map(({ payer, amount, fair }) => ({ payer, amount: String(amount), fair: String(fair) })),
            status: STATUS[spend.status]!,
            txHash: event.txHash,
            timeMs: Date.parse(event.ledgerClosedAt),
          };
        }),
      );
    },

    async unlocks(lineId) {
      return (await events("unlocked", lineId)).map((event) => {
        const data = scValToNative(event.value);
        return { quakeId: data.quake_id, openUntil: Number(data.open_until), txHash: event.txHash, timeMs: Date.parse(event.ledgerClosedAt) };
      });
    },

    async quake(quakeId) {
      const found = read(await registry.get({ quake_id: quakeId }));
      return found
        ? {
            quakeId: found.quake_id,
            timeMs: Number(found.time_ms),
            latE6: found.lat_e6,
            lonE6: found.lon_e6,
            depthM: found.depth_m,
            magX10: found.mag_x10,
          }
        : null;
    },

    async fxPrice(currency) {
      const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(currency)]);
      const data = (await view(config.reflectorFx, "lastprice", [asset])) as { price: bigint; timestamp: bigint } | null | undefined;
      return data ? { price: String(data.price), timestamp: Number(data.timestamp) } : null;
    },

    async zoneInputs(lineId, quakeId) {
      return unwrap(await client.zone_inputs({ line_id: lineId, quake_id: quakeId }));
    },

    async linesOf(recipient) {
      return (await events("line_created"))
        .filter((event) => scValToNative(event.value).recipient === recipient)
        .map((event) => Number(scValToNative(event.topic[1]!)));
    },

    async signAndSubmit(call): Promise<Submitted> {
      const tx = await build(call);
      // A refusal is known before the passkey prompt and nothing was signed.
      read(tx);
      const { hash } = await config.sign(tx);
      return { txHash: hash, id: call.fn === "create_line" || call.fn === "spend" ? await returned(hash) : null };
    },
  };
}

const proofArg = ({ a, b, c }: ZoneProof) => ({ a: Buffer.from(a), b: Buffer.from(b), c: Buffer.from(c) });
