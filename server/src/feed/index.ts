// GET /api/feed: the USGS events of the last days, each with the EMSC reading that agrees with
// it and its state in quake-registry. The values shown are the feeds' own (AC-01), not the
// fixed-point ones that go on chain.
import { z } from "zod";
import type { FeedReading, FeedResponse } from "../../../packages/api/src/index.ts";
import type { Reading } from "../quake/index.ts";
import { loadFeeds, readStatus, sightings, type Feeds, type QuakeStatus, type WatchDeps } from "../watch/index.ts";

// A page reload within a minute does not ask the public feeds again.
const CACHE_MS = 60_000;
const EMSC_EVENT_PAGE = "https://www.seismicportal.eu/eventdetails.html?unid=";

type Display = Pick<FeedReading, "lat" | "lon" | "depthKm" | "mag" | "place" | "url">;
type Row = readonly [sourceId: string, display: Display];

const usgsItem = z
  .object({
    id: z.string(),
    properties: z.object({ mag: z.number(), place: z.string().nullish(), url: z.httpUrl() }),
    // GeoJSON order: longitude, latitude, depth in km.
    geometry: z.object({ coordinates: z.tuple([z.number(), z.number(), z.number()]) }),
  })
  .transform(({ id, properties: { mag, place, url }, geometry: { coordinates } }): Row => [
    id,
    { lat: coordinates[1], lon: coordinates[0], depthKm: coordinates[2], mag, place: place ?? "", url },
  ]);

const emscItem = z
  .object({
    properties: z.object({
      unid: z.string(),
      flynn_region: z.string().nullish(),
      lat: z.number(),
      lon: z.number(),
      // Positive kilometres, as USGS gives depth.
      depth: z.number(),
      mag: z.number(),
    }),
  })
  .transform(({ properties: { unid, flynn_region, lat, lon, depth, mag } }): Row => [
    unid,
    { lat, lon, depthKm: depth, mag, place: flynn_region ?? "", url: EMSC_EVENT_PAGE + encodeURIComponent(unid) },
  ]);

const collection = z.object({ features: z.array(z.unknown()) });

/** Display values by the event's id in its own feed. An item without them is left out. */
function displays(json: unknown, item: z.ZodType<Row>): Map<string, Display> {
  return new Map(
    collection.parse(json).features.flatMap((feature) => {
      const row = item.safeParse(feature);
      return row.success ? [row.data] : [];
    }),
  );
}

function toFeedReading(reading: Reading, shown: Map<string, Display>): FeedReading | undefined {
  const display = shown.get(reading.source_id);
  return display && { sourceId: reading.source_id, author: reading.author, timeMs: reading.time_ms, ...display };
}

/** `days` → FeedResponse. Throws an UpstreamError when USGS or the registry read fails. */
export function createFeed(deps: WatchDeps): (days: number) => Promise<FeedResponse> {
  // In memory only: on a serverless host the cache lives as long as the instance, so a cold
  // start asks the feeds again. The on-chain state is not cached.
  let cache: { atMs: number; feeds: Feeds } | undefined;
  return async (days) => {
    const nowMs = deps.now();
    if (!cache || nowMs - cache.atMs >= CACHE_MS) {
      cache = { atMs: nowMs, feeds: await loadFeeds(deps.fetch, nowMs) };
    }
    const { feeds } = cache;
    const usgsShown = displays(feeds.usgs.json, usgsItem);
    const emscShown = feeds.emsc ? displays(feeds.emsc.json, emscItem) : new Map<string, Display>();

    const listed = sightings(feeds, nowMs, days).flatMap((sighting) => {
      const usgs = toFeedReading(sighting.usgs, usgsShown);
      const emsc = sighting.emsc && toFeedReading(sighting.emsc, emscShown);
      return usgs ? [{ quakeId: sighting.usgs.quake_id, feeds: { usgs, ...(emsc && { emsc }) } }] : [];
    });

    const status = deps.quakeChain
      ? await readStatus(deps.quakeChain, listed.map(({ quakeId }) => quakeId))
      : new Map<string, QuakeStatus>();
    return {
      quakes: listed.map((quake) => {
        const stored = status.get(quake.quakeId);
        return { ...quake, onchain: { confirmed: stored?.confirmed ?? false, txHash: stored?.txHash ?? null } };
      }),
    };
  };
}
