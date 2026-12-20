import { Address, hash, Keypair, nativeToScVal, type rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createSettlementSigner } from "../payout/index.ts";
import { createLineChain, createQuakeChain, decodeEvents, demoPayerKeys, watcherKey } from "./index.ts";

const LINE = "CBW4YZYJWARFL6KBDGCL64KIEMIIRVXXLE5HWVXF5OGNIHLCRE5M4CQL";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const settlementKeypair = Keypair.random();
const payer = Keypair.random().publicKey();

const sym = (name: string) => xdr.ScVal.scvSymbol(name);
const map = (entries: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.entries(entries).map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val })));
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });

function preimage(contractId: string, fn: string): string {
  return xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
    new xdr.HashIdPreimageSorobanAuthorization({
      networkId: hash(Buffer.from("test")),
      nonce: xdr.Int64.fromString("1"),
      signatureExpirationLedger: 100,
      invocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({ contractAddress: new Address(contractId).toScAddress(), functionName: fn, args: [] }),
        ),
        subInvocations: [],
      }),
    }),
  ).toXdr("base64");
}

describe("the settlement key's authorization", () => {
  const sign = createSettlementSigner(settlementKeypair.secret()).authorize(settlementKeypair.publicKey(), LINE, "settle");

  it("signs line.settle", async () => {
    await expect(sign(preimage(LINE, "settle"))).resolves.toMatchObject({ signerAddress: settlementKeypair.publicKey() });
  });

  it("refuses another function and another contract", async () => {
    await expect(sign(preimage(LINE, "spend"))).rejects.toThrow("authorizes settle");
    await expect(sign(preimage(USDC, "settle"))).rejects.toThrow("authorizes settle");
  });
});

it("decodes spent and transfer events of one transaction", () => {
  const event = (contractId: string, topics: xdr.ScVal[], data: xdr.ScVal) =>
    new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: new Address(contractId).toScAddress().value as xdr.ContractId,
      type: xdr.ContractEventType.contract,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    });
  const share = map({ amount: i128(5n), fair: i128(5n), payer: new Address(payer).toScVal() });
  const decoded = decodeEvents([
    event(LINE, [sym("spent"), u32(1)], map({ order_ref: nativeToScVal("order-1"), shares: xdr.ScVal.scvVec([share]), spend_id: u32(7) })),
    event(USDC, [sym("transfer"), new Address(payer).toScVal(), new Address(LINE).toScVal()], i128(5n)),
  ]);
  expect(decoded).toEqual({
    spent: [{ contractId: LINE, spendId: 7, orderRef: "order-1", shares: [{ payer, amount: 5n, fair: 5n }] }],
    transfers: [{ contractId: USDC, from: payer, to: LINE, amount: 5n }],
  });
});

it("reads an order's spend from the line's Order(order_ref) storage entry", async () => {
  const stored = xdr.ScVal.scvVec([sym("Order"), nativeToScVal("a", { type: "string" })]).toXdr("base64");
  const server = {
    getLedgerEntries: async (key: xdr.LedgerKey) => {
      const data = key.value as xdr.LedgerKeyContractData;
      const hit = data.key.toXdr("base64") === stored && data.durability === xdr.ContractDataDurability.persistent;
      return { entries: hit ? [{ val: { type: "contractData", value: { val: u32(4) } } }] : [] };
    },
  } as unknown as rpc.Server;
  const chain = createLineChain({
    server,
    rpcUrl: "https://rpc.example",
    line: LINE,
    source: null,
    settlement: settlementKeypair.publicKey(),
    key: createSettlementSigner(undefined),
  });
  await expect(chain.spendByOrderRef("a")).resolves.toBe(4);
  await expect(chain.spendByOrderRef("b")).resolves.toBeNull();
});

it("reads attested and confirmed quakes from the registry's storage entries", async () => {
  const entry = (name: string, quakeId: string, val: xdr.ScVal) => ({
    val: {
      type: "contractData",
      value: { key: xdr.ScVal.scvVec([sym(name), nativeToScVal(quakeId)]), val },
    },
  });
  const readings = (...feeds: string[]) => xdr.ScVal.scvVec(feeds.map((feed) => map({ feed: nativeToScVal(feed) })));
  const server = {
    getLedgerEntries: async () => ({
      entries: [entry("Readings", "q1", readings("usgs")), entry("Readings", "q2", readings("usgs", "emsc")), entry("Quake", "q2", map({}))],
    }),
    getHealth: async () => ({ oldestLedger: 1 }),
    getEvents: async () => ({
      events: [{ topic: [sym("confirmed"), nativeToScVal("q2")], txHash: "abc" }],
      cursor: `${10n << 32n}-0`,
      latestLedger: 10,
    }),
  } as unknown as rpc.Server;
  const chain = createQuakeChain({ server, rpcUrl: "https://rpc.example", registry: LINE, watchers: { usgs: null, emsc: null } });
  expect(Object.fromEntries(await chain.status(["q1", "q2", "q3"]))).toEqual({
    q1: { attested: ["usgs"], confirmed: false, txHash: null },
    q2: { attested: ["usgs", "emsc"], confirmed: true, txHash: "abc" },
  });
});

it("takes a watcher secret only for that watcher's account", () => {
  const keypair = Keypair.random();
  expect(watcherKey(keypair.secret(), keypair.publicKey())?.publicKey()).toBe(keypair.publicKey());
  expect(watcherKey(keypair.secret(), payer)).toBeNull();
  expect(watcherKey("garbage", payer)).toBeNull();
  expect(watcherKey(undefined, null)).toBeNull();
});

it("parses DEMO_PAYER_SECRETS only when given three valid seeds", () => {
  const keys = [Keypair.random(), Keypair.random(), Keypair.random()];
  const parsed = demoPayerKeys(keys.map((key) => key.secret()).join(" , "));
  expect(parsed?.map((key) => key.publicKey())).toEqual(keys.map((key) => key.publicKey()));
  expect(demoPayerKeys(undefined)).toBeNull();
  expect(demoPayerKeys(keys.slice(0, 2).map((key) => key.secret()).join(","))).toBeNull();
  expect(demoPayerKeys(`${keys[0]!.secret()},bad,${keys[2]!.secret()}`)).toBeNull();
});
