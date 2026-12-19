// The watchers: read the USGS and EMSC feeds, pair their readings and attest them to
// quake-registry (the tick). GET /api/feed shares the feed loader and the chain port from here.
import type { TickResponse } from "../../../packages/api/src/index.ts";
import { fromEmsc, fromUsgs, matchEmsc, type Reading } from "../quake/index.ts";

const USGS_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson";
// minmag=4.0, not 4.5: EMSC rates some USGS M4.5 events lower, and the agreement rule allows 0.5.
// limit=1000: a week held about 240 such events when this was written (2026-12-19).
const EMSC_URL =
  "https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmag=4.0&orderby=time&limit=1000";
const USER_AGENT = "generic-client";
// Both feeds answer in well under a second; the route itself has to stay under 10 s.
const TIMEOUT_MS = 5_000;
const DAY_MS = 86_400_000;
const AGREE_TIME_MS = 60_000;

// The registry's rules look back 7 days at most (`max_age_secs`), and so do the USGS feed and the tick.
const WINDOW_DAYS = 7;

/**
 * At most this many `attest` transactions per tick, oldest event first. One attestation waits
 * for a ledger (about 5 s), and the hosting function's time is short.
 */
export const MAX_ATTESTS_PER_TICK = 4;

/** A feed or the registry did not answer as needed. The router answers 502 UPSTREAM with the message. */
export class UpstreamError extends Error {
  override readonly name = "UpstreamError";
}

/** What quake-registry holds for one quake id. */
export type QuakeStatus = {
  /** The feeds whose reading is stored (`readings`). */
  attested: Reading["feed"][];
  /** `get` returns the quake. */
  confirmed: boolean;
  /**
   * Hash of the transaction that emitted `confirmed`, 64 lower-case hex characters. null when
   * the quake is not confirmed or the RPC no longer serves that event.
   */
  txHash: string | null;
};

/**
 * The chain port: quake-registry as the tick and the feed route see it. The adapter over the
 * packages/chain bindings implements it; tests fake it.
 */
export type QuakeChain = {
  /** The state of each id. An id that is missing from the answer has nothing stored. */
  status(quakeIds: string[]): Promise<Map<string, QuakeStatus>>;
  /**
   * Submits `attest(reading)` signed by the watcher of `reading.feed`, waits for the result and
   * resolves with the transaction hash. Rejects when the transaction fails or does not land.
   */
  attest(reading: Reading): Promise<string>;
};

export type WatchDeps = {
  /** Reaches the two public feeds. */
  fetch: typeof fetch;
  /** Epoch milliseconds. */
  now: () => number;
  /** null while no quake-registry is deployed. */
  quakeChain: QuakeChain | null;
};

type Feed = {
  /** The feed's own JSON: GET /api/feed takes the raw display values from it. */
  json: unknown;
  readings: Reading[];
};
export type Feeds = {
  usgs: Feed;
  /** null when EMSC did not answer or its answer was not a feature collection. */
  emsc: Feed | null;
};

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

async function loadFeed(doFetch: typeof fetch, url: string, parse: (json: unknown) => Reading[]): Promise<Feed> {
  const response = await doFetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json: unknown = await response.json();
  return { json, readings: parse(json) };
}

/**
 * One request to each feed, in parallel. USGS is the canonical feed: when it fails, this
 * throws. When EMSC fails, the USGS events come back alone.
 */
export async function loadFeeds(doFetch: typeof fetch, nowMs: number): Promise<Feeds> {
  // FDSN times are UTC without a zone suffix. The extra minute keeps the EMSC match of an
  // event at the edge of the window.
  const start = new Date(nowMs - WINDOW_DAYS * DAY_MS - AGREE_TIME_MS).toISOString().slice(0, 19);
  const [usgs, emsc] = await Promise.allSettled([
    loadFeed(doFetch, USGS_URL, (json) => fromUsgs(json, nowMs)),
    loadFeed(doFetch, `${EMSC_URL}&start=${start}`, (json) => fromEmsc(json, nowMs)),
  ]);
  if (usgs.status === "rejected") throw new UpstreamError(`USGS feed failed: ${reason(usgs.reason)}`);
  if (emsc.status === "rejected") console.warn(`EMSC feed failed: ${reason(emsc.reason)}`);
  return { usgs: usgs.value, emsc: emsc.status === "fulfilled" ? emsc.value : null };
}

/** One USGS event and the EMSC reading that agrees with it (quake-registry.md §5), if any. */
export type Sighting = { usgs: Reading; emsc: Reading | undefined };

/** The USGS events of the last `days` days in feed order (newest first), each with its EMSC match. */
export function sightings(feeds: Feeds, nowMs: number, days: number): Sighting[] {
  // Match over the whole feed first, so a reading pairs with the same event whatever `days` is.
  const matches = matchEmsc(feeds.usgs.readings, feeds.emsc?.readings ?? []);
  return feeds.usgs.readings
    .map((usgs, index) => ({ usgs, emsc: matches[index] }))
    .filter(({ usgs }) => usgs.time_ms >= nowMs - days * DAY_MS);
}

/** `quakeChain.status`, with a failure turned into an UpstreamError. */
export async function readStatus(quakeChain: QuakeChain, quakeIds: string[]): Promise<Map<string, QuakeStatus>> {
  try {
    return await quakeChain.status(quakeIds);
  } catch (cause) {
    throw new UpstreamError(`quake-registry read failed: ${reason(cause)}`, { cause });
  }
}

/**
 * One tick of POST /api/watch/tick. For every USGS event of the window that is not confirmed:
 * attest its USGS reading, then the agreeing EMSC reading, unless the registry already stores
 * them. Safe to repeat: a tick that finds everything stored sends nothing.
 */
export async function tick(deps: WatchDeps): Promise<TickResponse> {
  const { quakeChain } = deps;
  if (!quakeChain) throw new UpstreamError("quake-registry is not deployed");
  const nowMs = deps.now();
  const seen = sightings(await loadFeeds(deps.fetch, nowMs), nowMs, WINDOW_DAYS);
  const before = await readStatus(quakeChain, seen.map(({ usgs }) => usgs.quake_id));

  const todo = seen
    .sort((a, b) => a.usgs.time_ms - b.usgs.time_ms)
    .flatMap(({ usgs, emsc }) => {
      const stored = before.get(usgs.quake_id);
      if (stored?.confirmed) return [];
      // USGS first: the registry takes an EMSC reading only under a stored USGS one.
      return (emsc ? [usgs, emsc] : [usgs]).filter((reading) => !stored?.attested.includes(reading.feed));
    })
    .slice(0, MAX_ATTESTS_PER_TICK);

  const attested: TickResponse["attested"] = [];
  const failed: TickResponse["failed"] = [];
  for (const reading of todo) {
    const entry = { quakeId: reading.quake_id, feed: reading.feed };
    // Its USGS reading has just failed, so the registry would answer NoPrimary.
    if (failed.some(({ quakeId }) => quakeId === entry.quakeId)) continue;
    try {
      attested.push({ ...entry, txHash: await quakeChain.attest(reading) });
    } catch (cause) {
      failed.push({ ...entry, message: reason(cause) });
    }
  }

  const touched = [...new Set(attested.map(({ quakeId }) => quakeId))];
  const after = touched.length > 0 ? await readStatus(quakeChain, touched) : before;
  return { attested, confirmed: touched.filter((quakeId) => after.get(quakeId)?.confirmed), failed };
}
