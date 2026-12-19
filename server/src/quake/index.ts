// Pure core of the quake watchers: feed JSON → Reading, and the registry's agreement rule.
// No network and no clock in here. Source of truth: docs/architecture/contracts/quake-registry.md
// (§3 encoding, §5 agreement). The contract checks the same rule on the same integers.
//
// matchEmsc tie-break: when several EMSC readings agree with a USGS reading, the closest in
// time wins; at the same time gap, the closest in distance; at the same distance, the earlier
// one in the candidate list.
import { z } from "zod";

const int = (min: number, max: number) => z.int().min(min).max(max);
const U32_MAX = 0xffff_ffff;

// The contract's Reading, field for field. Every number is an integer in a JS number;
// time_ms is a u64 on chain, so the caller turns it into a bigint for the binding.
// The ranges are the contract's types and its coordinate check (quake-registry.md §4).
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
  mag_x10: int(0, U32_MAX),
});

export type Reading = z.infer<typeof readingSchema>;

// `+ 0` turns the -0 that Math.round gives for a tiny negative product into 0.
const toE6 = (degrees: number): number => Math.round(degrees * 1e6) + 0;
const toDepthM = (depthKm: number): number => Math.round(Math.abs(depthKm) * 1000);
const toMagX10 = (magnitude: number): number => Math.round(magnitude * 10);
const toAuthor = (agency: string | null | undefined): string =>
  (agency ?? "").replace(/[^A-Za-z0-9_]/gu, "_").slice(0, 32) || "unknown";

const usgsFeature = z
  .object({
    id: z.string(),
    properties: z.object({ net: z.string().nullish(), time: z.number(), mag: z.number() }),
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

/** Throws when `json` is not a feature collection; a feature that does not parse is skipped. */
function readings(json: unknown, feature: z.ZodType<Reading>): Reading[] {
  return featureCollection.parse(json).features.flatMap((item) => {
    const parsed = feature.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** USGS GeoJSON summary feed (`4.5_week.geojson`) → readings, in feed order. */
export const fromUsgs = (json: unknown): Reading[] => readings(json, usgsFeature);

/** EMSC `fdsnws/event/1/query?format=json` answer → readings with `quake_id: ""`, in feed order. */
export const fromEmsc = (json: unknown): Reading[] => readings(json, emscFeature);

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
 * The EMSC reading that agrees with the USGS one, with `quake_id` set to the USGS id so it is
 * ready to attest. Several agree: see the tie-break at the top of this file.
 */
export function matchEmsc(usgs: Reading, candidates: Reading[]): Reading | undefined {
  const timeGap = (r: Reading) => Math.abs(r.time_ms - usgs.time_ms);
  // Plain squared distance in microdegrees, the same flat degrees the registry compares.
  const distance = (r: Reading) => (r.lat_e6 - usgs.lat_e6) ** 2 + (r.lon_e6 - usgs.lon_e6) ** 2;
  const [best] = candidates
    .filter((candidate) => agree(usgs, candidate))
    .sort((a, b) => timeGap(a) - timeGap(b) || distance(a) - distance(b));
  return best && { ...best, quake_id: usgs.quake_id };
}
