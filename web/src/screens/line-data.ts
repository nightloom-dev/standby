// Everything the line screen shows, read through the ports in one go and joined by address,
// quake id and order ref, and the few figures and words derived from it on more than one screen.
import type { PayStatusResponse, Share } from "@standby/api";
import { roomOf } from "../amounts/index.ts";
import type { FxPrice, LedgerEntry, Line, Payer, Ports, Quake, Spend, Unlock } from "../ports.ts";
import { shortId } from "../receipts/index.tsx";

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

/**
 * One line under a spend where a payer put in nothing, read from the line as it stands:
 * "Luis · Toronto has an empty wallet, so Ana · Madrid and Marta · London covered that share."
 * Null when every payer put something in, or nobody did.
 */
export function zeroShareNote(shares: Pick<Share, "payer" | "amount">[], data: Pick<LineData, "payers" | "names">): string | null {
  const none = shares.filter((share) => BigInt(share.amount) === 0n);
  const some = shares.filter((share) => BigInt(share.amount) > 0n);
  if (none.length === 0 || some.length === 0) return null;
  const name = (address: string): string => data.names[address] ?? shortId(address, 4, 4);
  const list = (items: string[]): string => new Intl.ListFormat("en-GB").format(items);
  const reasons = none.map(({ payer: address }) => {
    const payer = data.payers.find((each) => each.payer === address);
    const why =
      payer === undefined
        ? "put nothing in"
        : BigInt(payer.balance) === 0n
          ? "has an empty wallet"
          : BigInt(payer.allowance) === 0n
            ? "has no allowance left"
            : "has reached the cap";
    return `${name(address)} ${why}`;
  });
  return `${list(reasons)}, so ${list(some.map(({ payer }) => name(payer)))} covered ${none.length === 1 ? "that share" : "those shares"}.`;
}
