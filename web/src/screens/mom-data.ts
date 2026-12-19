// Everything mom's screen shows, read in one go for her wallet: her home on this device, her
// line, what the family can pay right now, and the newest confirmed quake that can open the line.
import type { FeedQuake, RateResponse } from "@standby/api";
import type { Home, Line, Ports, Quake } from "../ports.ts";
import { type LineData, loadLine } from "./line-data.ts";

/** The demo corridor (SPEC §2): payouts in the Philippines, in pesos. */
const COUNTRY = "PH";
const DAYS = 7;
/** How many of the newest confirmed events are checked against the rule and the radius. */
const CHECKED = 10;

/** A confirmed quake that meets the line's rule and is within the radius of home, on this device's reckoning. */
export type Candidate = { feed: FeedQuake; quake: Quake };

export type MomData = {
  home: Home | null;
  /** The newest line for this wallet, with everything the line screen reads; null when there is none. */
  line: LineData | null;
  feed: FeedQuake[];
  candidate: Candidate | null;
  rate: RateResponse;
};

/** The hex of a commitment, as `Line.home` holds it. */
export function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The checks of `unlock` (line.md §3) that the device can make before it proves anything. */
function opens(line: Line, quake: Quake, now: number): boolean {
  const { rule } = line;
  return quake.magX10 >= rule.minMagX10 && quake.timeMs >= rule.sinceMs && now - quake.timeMs <= rule.maxAgeSecs * 1000;
}

async function findCandidate(ports: Ports, line: Line, home: Home, feed: FeedQuake[]): Promise<Candidate | null> {
  const confirmed = feed
    .filter((event) => event.onchain.confirmed)
    .sort((a, b) => b.feeds.usgs.timeMs - a.feeds.usgs.timeMs)
    .slice(0, CHECKED);
  // The registry's own numbers, not the feed's: they are what the contract checks.
  const quakes = await Promise.all(confirmed.map((event) => ports.quake(event.quakeId)));
  const now = Date.now();
  for (const [index, quake] of quakes.entries()) {
    const event = confirmed[index];
    if (quake && event && opens(line, quake, now) && ports.zone.inZone(home, quake, line.rule.radiusKm)) {
      return { feed: event, quake };
    }
  }
  return null;
}

export async function loadMom(ports: Ports, address: string): Promise<MomData> {
  const [home, lineIds, rate, feed] = await Promise.all([
    ports.home.load(),
    ports.linesOf(address),
    ports.rate(COUNTRY),
    ports.feed(DAYS),
  ]);
  const lineId = lineIds.at(-1);
  const line = lineId === undefined ? null : await loadLine(ports, lineId);
  const closed = line !== null && line.line.openUntil * 1000 <= Date.now();
  const candidate = line !== null && home !== null && closed ? await findCandidate(ports, line.line, home, feed) : null;
  return { home, line, feed, candidate, rate };
}
