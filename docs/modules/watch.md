# watch

**Purpose.** The two watchers. One tick reads the USGS and EMSC feeds, pairs their readings with the quake core and attests to `quake-registry` what the registry does not store yet. The module also owns what the feed route shares with the tick: the feed loader and the chain port.

**Entry.** `server/src/watch/index.ts`. It imports `server/src/quake` and the types of `packages/api`. `server/src/feed` and the router import it.

**Route.** `POST /api/watch/tick`, no body, answers `TickResponse`. The router checks `Authorization: Bearer <TICK_TOKEN>` before it calls `tick` (see [server.md](server.md)).

**Exports.**

| Export | What it does |
| --- | --- |
| `tick(deps)` | One tick, described below. Resolves with `TickResponse`. Throws `UpstreamError` when no registry is deployed, when USGS fails, or when the registry cannot be read. |
| `loadFeeds(fetch, nowMs)` | One request to each feed, in parallel. Resolves with `Feeds`: per feed the JSON as it came and the `Reading[]` of the quake core. USGS down throws `UpstreamError`. EMSC down gives `emsc: null` and one `console.warn` line. |
| `sightings(feeds, nowMs, days)` | The USGS events of the last `days` days in feed order (newest first), each as `{ usgs, emsc }`. `emsc` is the agreeing reading from `matchEmsc`, with `quake_id` already set to the USGS id, or `undefined`. |
| `readStatus(quakeChain, quakeIds)` | `quakeChain.status`, with any failure turned into an `UpstreamError`. |
| `UpstreamError` | A feed or the registry did not answer as needed. The router answers `502 UPSTREAM` with its message. |
| `MAX_ATTESTS_PER_TICK` | `4`. See "Limits". |
| types `QuakeChain`, `QuakeStatus` | The chain port, below. |
| types `WatchDeps`, `Feeds`, `Sighting` | `WatchDeps` is `{ fetch, now, quakeChain }`: what `tick` and `createFeed` take. |

**The chain port.** Everything that touches the chain goes through this type. No Stellar code is in this module.

```ts
type QuakeStatus = {
  attested: ("usgs" | "emsc")[]; // feeds whose reading the registry stores (`readings`)
  confirmed: boolean;            // `get` returns the quake
  txHash: string | null;         // the transaction that emitted `confirmed`, 64 lower-case hex
};
type QuakeChain = {
  status(quakeIds: string[]): Promise<Map<string, QuakeStatus>>;
  attest(reading: Reading): Promise<string>;
};
```

- `status`: an id that is missing from the map has nothing stored. `txHash` is `null` when the quake is not confirmed or the RPC no longer serves the `confirmed` event.
- `attest`: signs with the watcher of `reading.feed`, submits, waits for the result and resolves with the transaction hash. It rejects when the transaction fails or does not land. `reading` is the quake core's `Reading`; `time_ms` is a JS number, so the adapter turns it into a `bigint` for the binding.
- `Deps.quakeChain` is `null` while no registry is deployed. `handle` wires `null` today, because `packages/chain` has no bindings yet.

**One tick.**

1. No registry (`quakeChain` is `null`): `UpstreamError`, before any request. The route answers `502 UPSTREAM`, "quake-registry is not deployed".
2. Load both feeds and take the USGS events of the last 7 days with their EMSC match.
3. Ask `status` for all of them, in one call.
4. Leave out every confirmed quake. For the rest, oldest first: the USGS reading if `attested` has no `usgs`, then the agreeing EMSC reading if `attested` has no `emsc`. Take the first 4 of that list.
5. Attest them one after another. A failure goes to `failed` with the error's message, and the tick goes on. The EMSC reading of a quake whose USGS reading has just failed is not sent: the registry would answer `NoPrimary`.
6. If anything was attested, ask `status` again for those ids. `confirmed` lists the ones that are confirmed now.

A second tick sends nothing new: step 4 finds every reading stored. A tick that attests nothing asks `status` once. The code does not assume the threshold: "confirmed" is what the port says.

`TickResponse` has a third list, `failed: { quakeId, feed, message }[]`. server-api.md does not list it yet.

**Feeds.**

- USGS: `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson`.
- EMSC: `https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmag=4.0&orderby=time&limit=1000&start=<time>`. `start` is 7 days and 60 s before now, as `YYYY-MM-DDTHH:MM:SS` in UTC with no zone suffix. The extra 60 s is the agreement rule's time tolerance.
- The parameter name `start` was checked with one request on 2026-12-19: 242 events came back, the oldest 7 days old.
- `minmag` is 4.0, not the 4.5 of SPEC AC-01. EMSC rates some USGS M4.5 events lower, and the agreement rule allows a difference of 0.5.
- Each request has a 5 s timeout and the header `User-Agent: generic-client`.
- An answer that is not a feature collection counts as a failed feed.

**Limits.**

- At most 4 `attest` transactions per tick, oldest event first. One attestation waits for a ledger, about 5 s on testnet, and the tick sends them one at a time: two transactions of one watcher cannot be in flight together.
- About 17 new M4.5+ events appear per day, so a tick every 5 minutes keeps up with room to spare. The first run after a deploy has a week to catch up on: about 118 events, 236 attestations, 59 ticks. That is 5 hours by the schedule; calling the route in a loop is faster.
- A reading that fails on every tick keeps one of the 4 slots until its event is older than 7 days.
- The pairing uses the USGS reading of the current feed. The registry compares with the USGS reading it stored first. If USGS revises an event between the tick that stored it and the tick that sends the EMSC reading, the registry can answer `Disagree`; the tick reports it in `failed` each time.
- No cache: every tick asks both feeds.
- If the second `status` call fails, the tick throws although its attestations are on chain. The next tick finds them stored.

**Schedule.** `.github/workflows/watch.yml` runs every 5 minutes and by hand. It posts to `<PROD_URL>/api/watch/tick` with the token and prints the answer. `PROD_URL` is a repository variable, `TICK_TOKEN` a secret. When either is missing the run ends green with a notice. A run fails when the route does not answer 2xx.

**Unverified until the contracts are deployed.**

- No implementation of `QuakeChain` exists. Nothing here has run against the registry: AC-02 is covered at unit level with a fake registry only.
- How long one `attest` takes, and so whether 4 fit into the hosting function's time. One new quake needs two transactions in a row, about 10 s, which is the whole design budget of server-api.md §1. The function's limit must allow more, or `MAX_ATTESTS_PER_TICK` must go down.
- How the adapter finds `txHash` (the `confirmed` event) and for how long the RPC serves it.
- The check that the watcher secrets match `deployments/testnet.json` (config.md §1) belongs to the adapter and is not written.
- `watch.yml` has not run: the repository has no `PROD_URL` and no deployed registry.

**Tests.** `npx vitest run server/src/watch`. Fake `fetch`, a fixed clock and a registry in memory; the feeds are the recorded ones of `server/src/quake/fixtures/`.
