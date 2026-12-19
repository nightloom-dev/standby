# feed

**Purpose.** The data behind the feed screen: the USGS events of the last days, each with the EMSC reading that agrees with it and with its state in `quake-registry`. The numbers are the feeds' own, so the screen equals the feed JSON (AC-01).

**Entry.** `server/src/feed/index.ts`. It imports `server/src/watch` (feed loader, pairing, chain port), the `Reading` type of `server/src/quake` and the types of `packages/api`. Only the router imports it.

**Route.** `GET /api/feed?days=N`, `N` from 1 to 7, default 7. The router parses the query with `feedQuerySchema` (`400 BAD_REQUEST` otherwise) and answers `FeedResponse`.

**Exports.**

| Export | What it does |
| --- | --- |
| `createFeed(deps)` | Takes `WatchDeps` (`{ fetch, now, quakeChain }`) and returns `(days) => Promise<FeedResponse>`. The returned function holds the cache. It throws `UpstreamError` when USGS fails or the registry cannot be read. |

**The answer.**

- One `FeedQuake` per USGS event of the last `days` days, newest first (the order of the USGS feed). `quakeId` is the USGS id.
- `feeds.usgs` is always there. `feeds.emsc` is there only when an EMSC reading agrees within the registry's tolerances (`matchEmsc` of the quake core). An EMSC event with no USGS partner is not listed.
- `sourceId`, `author` and `timeMs` come from the encoded `Reading`, so they equal what goes on chain.
- The other fields are read from the feed item itself:

| Field | USGS | EMSC |
| --- | --- | --- |
| `lat`, `lon` | `geometry.coordinates[1]`, `[0]` | `properties.lat`, `properties.lon` |
| `depthKm` | `geometry.coordinates[2]` | `properties.depth` (positive kilometres) |
| `mag` | `properties.mag` | `properties.mag` |
| `place` | `properties.place` | `properties.flynn_region` |
| `url` | `properties.url` | `https://www.seismicportal.eu/eventdetails.html?unid=<unid>` |

- A missing or `null` place becomes `""`. A USGS item whose `url` is not an http(s) link is left out, because the web renders it as a link.
- `onchain` comes from `quakeChain.status`, asked once for all listed ids. An id that the answer does not hold is `{ confirmed: false, txHash: null }`.

**The chain port.** `QuakeChain` of [watch.md](watch.md). The feed calls only `status`. While no registry is deployed (`quakeChain` is `null`, which is what `handle` wires today) every quake is `{ confirmed: false, txHash: null }` and nothing is asked.

**One feed down.**

- USGS fails, times out or sends something that is not a feature collection: `502 UPSTREAM`. There is nothing to list without the canonical feed.
- EMSC fails in the same ways: the USGS events are listed without `emsc`. The answer does not say that EMSC was down, so "no EMSC reading" and "EMSC did not answer" look the same on screen. The server writes one `console.warn` line.
- The registry read fails: `502 UPSTREAM`. Showing a confirmed quake as unconfirmed would be wrong.

**Cache.** The two feed answers are kept in memory for 60 s, so a page reload does not ask the public feeds again. One entry serves every `days` value: the feeds are always loaded for 7 days and filtered afterwards. On a serverless host the cache lives only as long as the instance; a cold start asks again. An answer without EMSC is cached too. A failed load is not. The on-chain state is never cached.

**Limits.**

- 5 s timeout per feed (in `watch`), then the registry read. The route has no retry.
- EMSC is asked for at most 1000 events of M4.0+; a week held 242 on 2026-12-19.
- Two requests that arrive together on a cold cache both load the feeds.

**Live check, 2026-12-19 (about 10:00 UTC).** `handle` called once in-process with `GET /api/feed?days=7`, no key and no registry. The answer came in 0.4 s and parsed with `feedResponseSchema`: 117 quakes, 116 of them with an EMSC reading, none confirmed. The newest, USGS M4.6 `us7000u79f`, is paired with an EMSC M4.3 reading: this is the kind of event that `minmag=4.5` left without a partner (114 of 118 in the snapshot of [quake.md](quake.md)).

**Unverified until the contracts are deployed.**

- `onchain` has never come from a real registry: no implementation of `QuakeChain` exists.
- How long `status` takes for about 120 ids, and whether the route stays under 10 s with it.
- That `txHash` links to the transaction that emitted `confirmed` (AC-01, level P).

**Tests.** `npx vitest run server/src/feed`. Fake `fetch`, a fixed clock and a fake port; the feeds are the recorded ones of `server/src/quake/fixtures/`.
