// Everything the line screen shows, read through the ports in one go and joined by address,
// quake id and order ref. No number is derived here: derived figures are computed where they are
// drawn, from these raw reads.
import type { PayStatusResponse } from "@standby/api";
import { roomOf } from "../amounts/index.ts";
import type { FxPrice, LedgerEntry, Line, Payer, Ports, Quake, Spend, Unlock } from "../ports.ts";

export type LineData = {
  line: Line;
  payers: Payer[];
  ledger: LedgerEntry[];
  /** Newest first. `pay` is null when the server could not read the order. */
  spends: { spend: Spend; pay: PayStatusResponse | null }[];
  /** Newest first. `quake` is null when the registry no longer answers for it. */
  unlocks: { unlock: Unlock; quake: Quake | null }[];
  /** Reflector price per cap currency; null for a currency the oracle does not list. */
  prices: Record<string, FxPrice | null>;
  names: Record<string, string>;
};

export async function loadLine(ports: Ports, lineId: number): Promise<LineData> {
  const [line, payers, ledger, spends, unlocks, names] = await Promise.all([
    ports.line(lineId),
    ports.payers(lineId),
    ports.ledger(lineId),
    ports.spends(lineId),
    ports.unlocks(lineId),
    ports.names(lineId),
  ]);
  const currencies = [...new Set(payers.map((payer) => payer.cap.currency))].filter(
    (currency) => currency !== "USD",
  );
  const [prices, quakes, pays] = await Promise.all([
    Promise.all(currencies.map((currency) => ports.fxPrice(currency))),
    Promise.all(unlocks.map((unlock) => ports.quake(unlock.quakeId))),
    // A receipt without the server's half still shows the on-chain half.
    Promise.all(spends.map((spend) => ports.payStatus(spend.orderRef).catch(() => null))),
  ]);
  return {
    line,
    payers,
    ledger,
    spends: spends.map((spend, index) => ({ spend, pay: pays[index] ?? null })).reverse(),
    unlocks: unlocks.map((unlock, index) => ({ unlock, quake: quakes[index] ?? null })).reverse(),
    prices: Object.fromEntries(currencies.map((currency, index) => [currency, prices[index] ?? null])),
    names,
  };
}

/** What the line can pay now: its limit left, bounded by what the payers' rooms add up to (line.md §5). */
export function spendable(data: LineData): bigint {
  const left = BigInt(data.line.limit) - BigInt(data.line.used);
  const rooms = data.payers.reduce((sum, payer, index) => {
    const room = roomOf(payer, data.ledger[index]?.drawn ?? "0", data.prices[payer.cap.currency] ?? null);
    return sum + (room ?? 0n);
  }, 0n);
  return rooms < left ? rooms : left;
}
