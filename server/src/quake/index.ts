// Pure core of the quake watchers: feed JSON → Reading, and the registry's agreement rule.
// No network and no clock in here: the caller passes `now`. Source of truth:
// docs/architecture/contracts/quake-registry.md (§3 encoding, §5 agreement). The contract checks
// the same rule on the same integers.
import { z } from "zod";

const int = (min: number, max: number) => z.int().min(min).max(max);
const U32_MAX = 0xffff_ffff;
// Plausibility of an origin time: not before 2000-01-01 UTC, at most 5 minutes past `now`.
const EARLIEST_MS = Date.UTC(2000, 0, 1);
const MAX_AHEAD_MS = 5 * 60_000;

// The contract's Reading, field for field. Every number is an integer in a JS number;
// time_ms is a u64 on chain, so the caller turns it into a bigint for the binding.
// The ranges are the contract's types and its coordinate check (quake-registry.md §4), and a
// magnitude of 0.0 to 10.0.
const readingSchema = z.object({
  /** The USGS event id. "" on an EMSC reading until matchEmsc pairs it with a USGS one. */
  quake_id: z.string(),
  feed: z.enum(["usgs", "emsc"]),
  source_id: z.string().min(1),
  author: z.string(),
  time_ms: z.int().nonnegative(),
  lat_e6: int(-90_000_000, 90_000_000),
  lon_e6: int(-180_000_000, 180_000_000),
  depth_m: int(0, U32_MAX),
  mag_x10: int(0, 100),
});

export type Reading = z.infer<typeof readingSchema>;

/** round(value × scale), the one fixed-point encoding. `+ 0` turns the -0 that Math.round gives for a tiny negative product into 0. */
const fixed = (value: number, scale: number): number => Math.round(value * scale) + 0;
const toE6 = (degrees: number): number => fixed(degrees, 1e6);
const toDepthM = (depthKm: number): number => fixed(Math.abs(depthKm), 1000);
const toMagX10 = (magnitude: number): number => fixed(magnitude, 10);
const toAuthor = (agency: string | null | undefined): string =>
  (agency ?? "").replace(/[^A-Za-z0-9_]/gu, "_").slice(0, 32) || "unknown";

const usgsFeature = z
  .object({
    id: z.string(),
    // The feed also lists quarry blasts, explosions and the like; only earthquakes are read.
    properties: z.object({ type: z.literal("earthquake"), net: z.string().nullish(), time: z.number(), mag: z.number() }),
    // GeoJSON order: longitude, latitude, depth in km.
    geometry: z.object({ coordinates: z.tuple([z.number(), z.number(), z.number()]) }),
  })
  .transform(({ id, properties, geometry: { coordinates } }) => ({
    quake_id: id,
    feed: "usgs",
    source_id: id,
    author: toAuthor(properties.net),
    time_ms: properties.time,
    lat_e6: toE6(coordinates[1]),
    lon_e6: toE6(coordinates[0]),
    depth_m: toDepthM(coordinates[2]),
    mag_x10: toMagX10(properties.mag),
  }))
  .pipe(readingSchema);

const emscFeature = z
  .object({
    properties: z.object({
      unid: z.string(),
      auth: z.string().nullish(),
      // UTC with a trailing Z only: Date.parse would read a time without a zone as local time.
      time: z.iso.datetime(),
      lat: z.number(),
      lon: z.number(),
      depth: z.number(),
      mag: z.number(),
    }),
  })
  .transform(({ properties }) => ({
    quake_id: "",
    feed: "emsc",
    source_id: properties.unid,
    author: toAuthor(properties.auth),
    // EMSC sends 1 to 5 fraction digits; Date.parse drops what is past the millisecond.
    time_ms: Date.parse(properties.time),
    lat_e6: toE6(properties.lat),
    lon_e6: toE6(properties.lon),
    depth_m: toDepthM(properties.depth),
    mag_x10: toMagX10(properties.mag),
  }))
  .pipe(readingSchema);

const featureCollection = z.object({ features: z.array(z.unknown()) });

/**
 * Throws when `json` is not a feature collection. A feature that does not parse, or whose time is
 * implausible against `now` (epoch milliseconds), is skipped.
 */
function readings(json: unknown, feature: z.ZodType<Reading>, now: number): Reading[] {
  return featureCollection.parse(json).features.flatMap((item) => {
    const parsed = feature.safeParse(item);
    if (!parsed.success) return [];
    const { time_ms } = parsed.data;
    return time_ms >= EARLIEST_MS && time_ms <= now + MAX_AHEAD_MS ? [parsed.data] : [];
  });
}

/** USGS GeoJSON summary feed (`4.5_week.geojson`) → readings, in feed order. `now`: epoch ms. */
export const fromUsgs = (json: unknown, now: number): Reading[] => readings(json, usgsFeature, now);

/** EMSC `fdsnws/event/1/query?format=json` answer → readings with `quake_id: ""`, in feed order. `now`: epoch ms. */
export const fromEmsc = (json: unknown, now: number): Reading[] => readings(json, emscFeature, now);

/** The agreement rule of quake-registry.md §5. Every bound is inclusive; longitude does not wrap. */
export function agree(a: Reading, b: Reading): boolean {
  return (
    Math.abs(a.time_ms - b.time_ms) <= 60_000 &&
    Math.abs(a.lat_e6 - b.lat_e6) <= 1_000_000 &&
    Math.abs(a.lon_e6 - b.lon_e6) <= 1_000_000 &&
    Math.abs(a.mag_x10 - b.mag_x10) <= 5
  );
}

/**
 * Pairs USGS readings with agreeing EMSC readings, one to one: an EMSC event id matches at most one
 * USGS event and each USGS event at most one EMSC reading. Of all agreeing pairs the closest in time
 * is taken first; at the same time gap the closest in distance; at the same distance the earlier
 * USGS reading, then the earlier candidate. The answer lines up with `usgs`: each match is a copy
 * of the EMSC reading with `quake_id` set to the USGS id, ready to attest; `undefined` where none is left.
 */
export function matchEmsc(usgs: Reading[], candidates: Reading[]): (Reading | undefined)[] {
  const pairs = usgs.flatMap((primary, index) =>
    candidates.flatMap((candidate) =>
      agree(primary, candidate)
        ? [{
            index,
            match: { ...candidate, quake_id: primary.quake_id },
            gap: Math.abs(candidate.time_ms - primary.time_ms),
            // Plain squared distance in microdegrees, the same flat degrees the registry compares.
            distance: (candidate.lat_e6 - primary.lat_e6) ** 2 + (candidate.lon_e6 - primary.lon_e6) ** 2,
          }]
        : [],
    ),
  );
  // Array.prototype.sort is stable, so equal pairs keep the USGS order, then the candidate order.
  pairs.sort((a, b) => a.gap - b.gap || a.distance - b.distance);
  const matches: (Reading | undefined)[] = usgs.map(() => undefined);
  // Keyed by EMSC id, not position: an id listed twice in one answer still pairs only once.
  const taken = new Set<string>();
  for (const { index, match } of pairs) {
    if (matches[index] || taken.has(match.source_id)) continue;
    taken.add(match.source_id);
    matches[index] = match;
  }
  return matches;
}
