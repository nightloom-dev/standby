// GET /api/feed and POST /api/watch/tick: quakes from the feeds and their on-chain state.
import { z } from "zod";
import { timeMsSchema, txHashSchema } from "./conventions.ts";

/** Query of GET /api/feed. Query values arrive as strings, so `days` is coerced. */
export const feedQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(7).default(7),
});
export type FeedQuery = z.infer<typeof feedQuerySchema>;

/** One feed's raw values for an event, not the fixed-point ones (AC-01). */
export const feedReadingSchema = z.object({
  sourceId: z.string(),
  author: z.string(),
  timeMs: timeMsSchema,
  lat: z.number(),
  lon: z.number(),
  depthKm: z.number(),
  mag: z.number(),
  place: z.string(),
  // The feed's event page. The web renders it as a link, so only http(s) passes.
  url: z.httpUrl(),
});
export type FeedReading = z.infer<typeof feedReadingSchema>;

export const feedQuakeSchema = z.object({
  // The USGS event id.
  quakeId: z.string(),
  // `emsc` is present only when an EMSC event agrees with the USGS one (quake-registry.md §5).
  feeds: z.object({ usgs: feedReadingSchema, emsc: feedReadingSchema.optional() }),
  // `txHash` is the transaction that emitted `confirmed`; null if not confirmed or no longer served.
  onchain: z.object({ confirmed: z.boolean(), txHash: txHashSchema.nullable() }),
});
export type FeedQuake = z.infer<typeof feedQuakeSchema>;

export const feedResponseSchema = z.object({ quakes: z.array(feedQuakeSchema) });
export type FeedResponse = z.infer<typeof feedResponseSchema>;

const feedNameSchema = z.enum(["usgs", "emsc"]);

/** What one tick attested, which quake ids it confirmed and which attestations failed. */
export const tickResponseSchema = z.object({
  attested: z.array(z.object({ quakeId: z.string(), feed: feedNameSchema, txHash: txHashSchema })),
  confirmed: z.array(z.string()),
  // A failed attestation does not stop the tick; the next tick tries it again.
  failed: z.array(z.object({ quakeId: z.string(), feed: feedNameSchema, message: z.string() })),
});
export type TickResponse = z.infer<typeof tickResponseSchema>;
