// The fixture chain: the line contract's state as the preview's writes change it, so a
// click-through (link a home, unlock, pay, refund, create a line, join) shows on every screen.
// The rules are line.md's §3 to §5; the cryptography is not: a proof here is never checked.
import type { Share } from "@standby/api";
import { roomOf } from "../src/amounts/index.ts";
import {
  type LedgerEntry,
  type Line,
  type LineCall,
  type Payer,
  PortError,
  type Spend,
  type Submitted,
  type Unlock,
} from "../src/ports.ts";
import { ledger, line, payers, prices, registryQuake, spends, unlocks } from "./family.ts";

/** Test USDC a payer who joins in the preview holds. */
const NEW_PAYER_BALANCE = "5000000000";

type LineState = { line: Line; payers: Payer[]; ledger: LedgerEntry[]; unlocks: Unlock[] };

/** Lines by `lineId − 1`, spends by `spendId − 1`: both count from 1 (line.md §1). */
export type Chain = { lines: LineState[]; spends: Spend[] };

export function createChain(): Chain {
  return structuredClone({ lines: [{ line, payers, ledger, unlocks }], spends });
}

export function lineState(chain: Chain, lineId: number): LineState {
  const state = chain.lines[lineId - 1];
  if (!state) throw new PortError("NotFound", `No line ${lineId} in the fixtures`);
  return state;
}

/** 32 random bytes as hex: a transaction hash or a commitment. */
export function randomHex(bytes = 32): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The weight split of `amount` over `weights` (line.md §5): the remainder goes one stroop each to the first. */
function weightSplit(amount: bigint, weights: bigint[]): bigint[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0n);
  const base = weights.map((weight) => (amount * weight) / total);
  let left = amount - base.reduce((sum, part) => sum + part, 0n);
  return base.map((part) => (left-- > 0n ? part + 1n : part));
}

/** line.md §5: fair shares by weight, then pin every payer whose share exceeds their room. Null = InsufficientLine. */
export function split(amount: bigint, weights: bigint[], rooms: bigint[]): { amount: bigint; fair: bigint }[] | null {
  const fair = weightSplit(amount, weights);
  if (rooms.reduce((sum, room) => sum + room, 0n) < amount) return null;
  const pinned = new Set<number>();
  for (;;) {
    const free = weights.map((_, index) => index).filter((index) => !pinned.has(index));
    const left = amount - [...pinned].reduce((sum, index) => sum + (rooms[index] ?? 0n), 0n);
    const parts = weightSplit(left, free.map((index) => weights[index] ?? 0n));
    const over = free.filter((index, at) => (parts[at] ?? 0n) > (rooms[index] ?? 0n));
    if (over.length === 0) {
      return weights.map((_, index) => ({
        amount: pinned.has(index) ? (rooms[index] ?? 0n) : (parts[free.indexOf(index)] ?? 0n),
        fair: fair[index] ?? 0n,
      }));
    }
    for (const index of over) pinned.add(index);
  }
}

/** `line.preview`: steps 1–4 of `spend` (line.md §3). */
export function preview(chain: Chain, lineId: number, amount: bigint, nowMs: number): Share[] {
  const state = lineState(chain, lineId);
  if (nowMs >= state.line.openUntil * 1000) throw new PortError("LineClosed", `Line ${lineId} is closed`);
  if (BigInt(state.line.used) + amount > BigInt(state.line.limit)) throw new PortError("OverLimit", "Over the limit");
  const rooms = state.payers.map((payer, index) => {
    const room = roomOf(payer, state.ledger[index]?.drawn ?? "0", prices[payer.cap.currency] ?? null);
    if (room === null) throw new PortError("UnknownCurrency", `No price for ${payer.cap.currency}`);
    return room;
  });
  const shares = split(amount, state.payers.map((payer) => BigInt(payer.weightBps)), rooms);
  if (shares === null) throw new PortError("InsufficientLine", "The payers' rooms do not cover the amount");
  return shares.map((share, index) => ({
    payer: state.payers[index]?.payer ?? "",
    amount: share.amount.toString(),
    fair: share.fair.toString(),
  }));
}

const add = (value: string, delta: bigint): string => (BigInt(value) + delta).toString();

/** Moves a spend's shares: `sign` 1 for `spend`, −1 for a refund, which gives no allowance back (line.md §3). */
function move(state: LineState, spend: Spend, sign: bigint): void {
  state.line.used = add(state.line.used, sign * BigInt(spend.amount));
  spend.shares.forEach((share, index) => {
    const payer = state.payers[index];
    const entry = state.ledger[index];
    if (!payer || !entry) return;
    payer.balance = add(payer.balance, -sign * BigInt(share.amount));
    if (sign > 0n) payer.allowance = add(payer.allowance, -BigInt(share.amount));
    entry.drawn = add(entry.drawn, sign * BigInt(share.amount));
    entry.delta = add(entry.delta, sign * (BigInt(share.amount) - BigInt(share.fair)));
  });
}

/** One of the five calls a browser may send (server-api.md §6), signed by `caller`. */
export function submit(chain: Chain, caller: string, call: LineCall, nowMs: number): Submitted {
  const txHash = randomHex();
  switch (call.fn) {
    case "create_line": {
      const lineId = chain.lines.length + 1;
      chain.lines.push({
        line: { lineId, owner: caller, recipient: call.recipient, rule: call.rule, limit: call.limit, used: "0", home: null, createdMs: nowMs, openUntil: 0 },
        payers: [],
        ledger: [],
        unlocks: [],
      });
      return { txHash, id: lineId };
    }
    case "join": {
      const state = lineState(chain, call.lineId);
      if (call.cap.currency !== "USD" && !prices[call.cap.currency]) {
        throw new PortError("UnknownCurrency", `No price for ${call.cap.currency}`);
      }
      const known = state.payers.find((payer) => payer.payer === caller);
      if (known) Object.assign(known, { weightBps: call.weightBps, cap: call.cap, allowance: call.allowance });
      else {
        state.payers.push({ payer: caller, weightBps: call.weightBps, cap: call.cap, allowance: call.allowance, balance: NEW_PAYER_BALANCE });
        state.ledger.push({ payer: caller, drawn: "0", delta: "0" });
      }
      return { txHash, id: null };
    }
    case "set_home": {
      const state = lineState(chain, call.lineId);
      state.line.home = [...call.commitment].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      return { txHash, id: null };
    }
    case "unlock": {
      const state = lineState(chain, call.lineId);
      const quake = registryQuake(call.quakeId);
      const { rule } = state.line;
      if (state.line.home === null) throw new PortError("NoHome", "The line has no home");
      if (quake === null) throw new PortError("NotConfirmed", `${call.quakeId} is not confirmed`);
      if (quake.magX10 < rule.minMagX10) throw new PortError("BelowMagnitude", "Too weak");
      if (quake.timeMs < rule.sinceMs) throw new PortError("BeforeSince", "Before the line counts events");
      if (nowMs - quake.timeMs > rule.maxAgeSecs * 1000) throw new PortError("TooOld", "Too old");
      state.line.openUntil = Math.floor(nowMs / 1000) + rule.openSecs;
      state.unlocks.push({ quakeId: call.quakeId, openUntil: state.line.openUntil, txHash, timeMs: nowMs });
      return { txHash, id: null };
    }
    case "spend": {
      const state = lineState(chain, call.lineId);
      const shares = preview(chain, call.lineId, BigInt(call.amount), nowMs);
      const spendId = chain.spends.length + 1;
      const spend: Spend = { spendId, lineId: call.lineId, amount: call.amount, orderRef: call.orderRef, shares, status: "pending", txHash, timeMs: nowMs };
      chain.spends.push(spend);
      move(state, spend, 1n);
      return { txHash, id: spendId };
    }
  }
}

/** `line.settle`: the server's call once Gaian's order is terminal. */
export function settle(chain: Chain, spendId: number, paid: boolean): void {
  const spend = chain.spends[spendId - 1];
  if (!spend) throw new PortError("NotFound", `No spend ${spendId}`);
  if (spend.status !== "pending") throw new PortError("AlreadySettled", `Spend ${spendId} is settled`);
  spend.status = paid ? "paid" : "refunded";
  if (!paid) move(lineState(chain, spend.lineId), spend, -1n);
}
