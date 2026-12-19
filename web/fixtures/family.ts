// Fixture family for the preview entry and the tests: mom in the Philippines and three siblings
// abroad, as the chain and the server would report them. The numbers are consistent with
// line.md: shares add up to each spend, drawn adds up to used, the ledger sums to zero.
//
// Story: the line is three days old. It first opened on a quake older than itself (a replay),
// paid a pharmacy and refunded a failed payout, then closed. Luis's wallet ran dry on the first
// spend, so the others covered him. Two hours ago a quake near home was confirmed on-chain: the
// line is on standby, waiting for mom's phone to prove it and open it (fixtures/chain.ts).
import type { PayStatusResponse } from "@standby/api";
import type { FxPrice, LedgerEntry, Line, Payer, Quake, Spend, Unlock } from "../src/ports.ts";
import { fixtureQuakes, NOW, REPLAY_QUAKE_ID } from "./quakes.ts";

const HOUR = 3_600_000;
const OPEN_SECS = 172_800;

const LINE_ID = 1;
export const LINE_CONTRACT = "CWUKLNX6K57HULYRO5TXHO7O6GBA3GMZ4UF5FRUX5AKFECBED2MD6TZB";
export const REGISTRY_CONTRACT = "CYIRRA7P2GFCKXTYNXLP4VTI3BJXE73E46XMVPVLCSMV4AERY6KMHM7H";

const MOM = "C7KNOT6F3GBNNN5TJ5G573KPXLSO4RJTCP7BXVY2BCCMJQQJU4TIR4Y2";
const ANA = "C5NCRJHQKBBRKWWRWCQWSEQYIYI7LYWSTMXRBFDXBDZFKVXDM2I3VPUT";
const LUIS = "CO5QP5N4JICT6627A6N6ASBVBKF4MXY5LPZ7VMZIOVO6QGF2PHKC3BHV";
const MARTA = "CVBWHGVG6267NJD6IAGMHMFY3HHUAQISAV3D4ECOJL2HYWMR346CUXDB";

/** Mom's label names her country only: where she lives is never shown outside her own phone. */
export const names: Record<string, string> = {
  [MOM]: "Mom · Philippines",
  [ANA]: "Ana · Madrid",
  [LUIS]: "Luis · Toronto",
  [MARTA]: "Marta · London",
};

/** Mom's passkey wallet: the preview's "Create wallet" on /mom finds this one. */
export const MOM_WALLET = MOM;

const createdMs = NOW - 72 * HOUR;
const replayUnlockMs = createdMs + 40 * 60_000;
const openUntil = (unlockMs: number): number => Math.floor(unlockMs / 1000) + OPEN_SECS;

export const line: Line = {
  lineId: LINE_ID,
  owner: ANA,
  recipient: MOM,
  rule: { minMagX10: 45, radiusKm: 100, openSecs: OPEN_SECS, sinceMs: createdMs - 168 * HOUR, maxAgeSecs: 604_800 },
  limit: "3000000000",
  used: "184000000",
  home: "6cedcaf8689803f64918ce541c6417f73bf51e5645f035b8fbe0d2e73e62087d",
  createdMs,
  openUntil: openUntil(replayUnlockMs),
};

// Each allowance was the cap in USDC at join time, less what the spends drew (a refund does not
// give allowance back, line.md §3). Luis's wallet held 5 USDC when the first spend drew on it.
export const payers: Payer[] = [
  { payer: ANA, weightBps: 4000, cap: { currency: "EUR", amount: "1200000000" }, allowance: "961076922", balance: "4125000000" },
  { payer: LUIS, weightBps: 3500, cap: { currency: "CAD", amount: "1500000000" }, allowance: "1018000000", balance: "0" },
  { payer: MARTA, weightBps: 2500, cap: { currency: "GBP", amount: "800000000" }, allowance: "798123078", balance: "2407500000" },
];

const priceTime = Math.floor((NOW - 140_000) / 1000);
export const prices: Record<string, FxPrice> = {
  EUR: { price: "108500000000000", timestamp: priceTime },
  CAD: { price: "71200000000000", timestamp: priceTime },
  GBP: { price: "126400000000000", timestamp: priceTime },
};

export const ledger: LedgerEntry[] = [
  { payer: ANA, drawn: "82461539", delta: "8861539" },
  { payer: LUIS, drawn: "50000000", delta: "-14400000" },
  { payer: MARTA, drawn: "51538461", delta: "5538461" },
];

const shares = (amounts: [string, string, string], fair: [string, string, string]) =>
  [ANA, LUIS, MARTA].map((payer, index) => ({ payer, amount: amounts[index] ?? "0", fair: fair[index] ?? "0" }));

const ORDER_PAID = "731fe5c7-e8d4-4d20-8a46-ae6040f18857";
const ORDER_REFUNDED = "bc4412cb-329b-49e0-b2da-28e90bedd0a1";

// Luis is pinned at his room (5 USDC, then 0); the other two split the rest 4000 : 2500 and the
// remainder stroop goes to Ana (line.md §5).
export const spends: Spend[] = [
  {
    spendId: 1,
    lineId: LINE_ID,
    amount: "184000000",
    orderRef: ORDER_PAID,
    shares: shares(["82461539", "50000000", "51538461"], ["73600000", "64400000", "46000000"]),
    status: "paid",
    txHash: "1078db6ee2af20156bd77dd37dde25dd9841af63ac9d119ed39c49d7d8cbb655",
    timeMs: NOW - 68 * HOUR,
  },
  {
    spendId: 2,
    lineId: LINE_ID,
    amount: "420000000",
    orderRef: ORDER_REFUNDED,
    shares: shares(["258461539", "0", "161538461"], ["168000000", "147000000", "105000000"]),
    status: "refunded",
    txHash: "fe573305206078e9d65af83bac55a312b942183c44ae7c28d0b2fcf2c33ac5b1",
    timeMs: NOW - 53 * HOUR,
  },
];

export const payStatus: Record<string, PayStatusResponse> = {
  [ORDER_PAID]: {
    status: 10,
    statusLabel: "completed",
    outcome: "paid",
    spendId: 1,
    paymentTxHash: "63a5e758b9d98b679edb9d532ae965170fa6421733bbfb54d7073e7e455c3997",
    settleTxHash: "f4011ca35c61bffe5a1a82324727cd20d563900619137d72636b57ee89520772",
  },
  [ORDER_REFUNDED]: {
    status: 20,
    statusLabel: "failed",
    outcome: "refunded",
    spendId: 2,
    paymentTxHash: "184f020ff8ce947ddb292b4b2f074746aae12a55e9976edc3319ee37a64422ca",
    settleTxHash: "dc2426d0ffd30286b78a033a5538330d20635320cee87e6b50f1606dbab37a5e",
  },
};

export const unlocks: Unlock[] = [
  {
    quakeId: REPLAY_QUAKE_ID,
    openUntil: openUntil(replayUnlockMs),
    txHash: "3b7b9e6200d4c9c8773d0ad479e618e93a0afa8908b08eec52800d8a30822655",
    timeMs: replayUnlockMs,
  },
];

/** The registry's `Quake` for every confirmed fixture event, in the fixed-point encoding of quake-registry.md §3. */
export function registryQuake(quakeId: string): Quake | null {
  const found = fixtureQuakes(true).find((quake) => quake.quakeId === quakeId && quake.onchain.confirmed);
  if (!found) return null;
  const { usgs } = found.feeds;
  return {
    quakeId,
    timeMs: usgs.timeMs,
    latE6: Math.round(usgs.lat * 1e6),
    lonE6: Math.round(usgs.lon * 1e6),
    depthM: Math.round(Math.abs(usgs.depthKm) * 1000),
    magX10: Math.round(usgs.mag * 10),
  };
}
