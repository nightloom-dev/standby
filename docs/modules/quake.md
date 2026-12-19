# quake

**Purpose.** The pure core behind the watchers and the feed route. It turns USGS and EMSC feed JSON into the `Reading` values that `quake-registry` stores, and applies the registry's agreement rule off-chain, so a watcher never sends a reading the contract would reject. No network, no clock (the caller passes `now`), no state. Source of truth: `docs/architecture/contracts/quake-registry.md`, §3 (encoding) and §5 (agreement).

**Entry.** `server/src/quake/index.ts`. `server/src/watch` and `server/src/feed` import it; it imports only `zod`.

**Exports.**

| Export | What it does |
| --- | --- |
| `type Reading` | The contract's `Reading`, field for field and with the same names: `quake_id`, `feed` (`"usgs"` or `"emsc"`), `source_id`, `author`, `time_ms`, `lat_e6`, `lon_e6`, `depth_m`, `mag_x10`. Every number is an integer in a JS `number`. `time_ms` is a `u64` on chain, so the caller turns it into a `bigint` for the binding. |
| `fromUsgs(json, now)` | USGS GeoJSON summary feed → `Reading[]`, in feed order. `quake_id` and `source_id` are the feature `id`. `now` is epoch milliseconds, for the time check below. |
| `fromEmsc(json, now)` | EMSC `fdsnws/event/1/query?format=json` answer → `Reading[]`, in feed order. `quake_id` is `""`: an EMSC reading has no USGS id until it is matched. |
| `agree(a, b)` | The agreement rule: time within 60 000 ms, `lat_e6` and `lon_e6` within 1 000 000 each, `mag_x10` within 5. Every bound is inclusive. Longitude does not wrap at the antimeridian. Depth, `author` and `source_id` are not compared. |
| `matchEmsc(usgs[], candidates[])` | Pairs USGS readings with agreeing EMSC readings, one to one. The answer lines up with `usgs`: at each position the matched EMSC reading, copied with `quake_id` set to that USGS id and ready to attest, or `undefined`. Neither input is changed. |

**Pairing.** An EMSC reading matches at most one USGS event, and each USGS event at most one EMSC reading. Of all agreeing pairs `matchEmsc` takes the closest in time first, then the next closest among readings still free, and so on. At the same time gap the closer in distance goes first, measured as flat degrees (`Δlat² + Δlon²`, no cosine correction) like the registry's own comparison. At the same distance the earlier USGS reading, then the earlier candidate. So when two USGS events agree with one EMSC reading, it goes to the one closer in time, and the other takes its next agreeing reading if one is left.

**Parsing.**

- An answer that is not an object with a `features` array throws (a `ZodError`). The caller handles it like a failed fetch, so a broken feed is never read as "no earthquakes".
- A feature that cannot be encoded is skipped, and the rest are returned. That covers: a missing or wrong-typed field, an empty id, a `null` magnitude or depth, a USGS time that is not a whole number of milliseconds, and an EMSC time that is not ISO 8601 UTC with a trailing `Z`.
- A USGS feature whose `properties.type` is not `earthquake` (quarry blast, explosion, missing) is skipped.
- Plausibility, checked on the encoded integers before a reading is returned; a feature outside is skipped:
  - magnitude 0.0 to 10.0: `mag_x10` in `0..=100`;
  - latitude −90° to 90° and longitude −180° to 180°: `lat_e6` in `±90_000_000`, `lon_e6` in `±180_000_000` (the contract traps outside);
  - depth: `depth_m` fits a `u32`, the registry's type, so at most 4 294 967.295 km;
  - origin time from 2000-01-01 00:00 UTC to 5 minutes past `now`, both ends included.
- Every fixed-point field goes through one encoding, `round(value × scale) + 0`, so none is ever `-0` (a magnitude of −0.04 is `mag_x10: 0`).
- Fields the encoding does not need are ignored.
- A missing or `null` agency (`net`, `auth`) is treated as empty, so `author` is `unknown`.
- Sub-millisecond digits of an EMSC time are dropped, not rounded.

**What the real feeds showed** (open question 2 of quake-registry.md).

- The EMSC names of §3 are right: `unid`, `auth`, `time`, `lat`, `lon`, `depth` and `mag`, all under `properties`. The feature `id` equals `properties.unid`.
- EMSC also has a field called `properties.source_id` (a numeric id, e.g. `"2106509"`). It is not the `Reading`'s `source_id`, which stays `unid`, the id the EMSC event page takes.
- EMSC `properties.depth` is positive kilometres. `geometry.coordinates[2]` is the same depth with a minus sign.
- EMSC `time` always ends in `Z` and carries one to five fraction digits.
- USGS `mag` and depth arrive as integers or decimals. Every `net` in the snapshot is `us`.
- EMSC `auth` in the snapshot: `EMSC` 182, `NEIC` 8, `GFZ` 4, `BMKG` 2, `UNA` 2, `UNM` 1, `AK` 1.
- Without a start time, `limit=200` reached back 12.5 days, more than the USGS week.

**Fixtures.** `server/src/quake/fixtures/usgs.json` and `emsc.json`, read by `index.test.ts` only. Both were fetched on 2026-12-19 (09:26 UTC), one request each:

- USGS: `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson` (118 events).
- EMSC: `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmag=4.5&limit=200&orderby=time` (200 events).

Trimmed to one shared time span: the 35 newest USGS events (2026-12-16 23:36 to 2026-12-19 08:30 UTC), and all 39 EMSC events from 60 s before the oldest of them onward. The text of every kept feature and of the envelope is the feed's own, byte for byte; only the line breaks between features changed. So `metadata.count` still says 118 and 200, and the USGS `bbox` covers the whole week.

On the fixtures 34 of 35 USGS events find an agreeing EMSC reading (the test prints the count and asserts at least 80%). On the full snapshots it was 114 of 118, with no USGS event that had two agreeing candidates. The largest differences among the matches: 7.8 s, 0.28° latitude, 0.35° longitude, 0.3 magnitude. The four unmatched events are M4.5 to M4.9. Probably EMSC rates them below 4.5 and `minmag=4.5` leaves them out of the answer; this was not checked, because it needs another request.

**Tests.** `npx vitest run server/src/quake`: `index.test.ts` (encoding, malformed input, plausibility), `match.test.ts` (agreement and pairing).
