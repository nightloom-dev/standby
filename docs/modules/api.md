# api

**Purpose.** The HTTP contract between `web/` and `server/` as code: one zod schema and one inferred type per type of [server-api.md](../architecture/contracts/server-api.md). The server types its answers and parses requests with them; the web parses every answer. The package imports nothing from the repo.

**Entry.** `packages/api/src/index.ts`. The web imports `@standby/api`; the server imports the file by relative path (see [server.md](server.md)).

**Exports.** Each schema is `<typeName>Schema`; the type has the name used in server-api.md.

| File | Route | Schemas (types) |
| --- | --- | --- |
| `errors.ts` | every route except `/api/rpc` | `apiErrorSchema` (`ApiError`), `errorCodeSchema` (`ErrorCode`: the closed list of §3), `errorStatus` (code → HTTP status) |
| `health.ts` | `GET /api/health` | `healthSchema` (`Health`); the contract ids and the balance are null before the first deploy |
| `feed.ts` | `GET /api/feed`, `POST /api/watch/tick` | `feedQuerySchema` (`FeedQuery`), `feedReadingSchema` (`FeedReading`), `feedQuakeSchema` (`FeedQuake`), `feedResponseSchema` (`FeedResponse`), `tickResponseSchema` (`TickResponse`) |
| `pay.ts` | `GET /api/rate`, `/api/pay/*` | `rateQuerySchema` (`RateQuery`), `rateResponseSchema` (`RateResponse`), `shareSchema` (`Share`), `payQuoteRequestSchema`, `payQuoteResponseSchema`, `payOrderRequestSchema`, `payOrderResponseSchema`, `paySendRequestSchema`, `paySendResponseSchema`, `payStatusResponseSchema` (types without the suffix, first letter upper case) |
| `send.ts` | `POST /api/send` | `sendRequestSchema` (`SendRequest`) |

`TickResponse` is one field ahead of server-api.md: `failed: { quakeId, feed, message }[]`, the attestations of a tick that did not go through ([watch.md](watch.md)).

`conventions.ts` holds the value formats of server-api.md §1 (stroops, Gaian decimals, transaction hashes, milliseconds, ids) and is not exported.

**No schema.** `POST /api/rpc` carries JSON-RPC unchanged. The answer of `POST /api/send` is not fixed yet (server-api.md, open question 6). `POST /api/watch/tick` and `GET /api/pay/:orderId` have no request body.

**Query schemas.** Parse `Object.fromEntries(url.searchParams)`: values arrive as strings, so `feedQuerySchema` coerces `days` and fills the default 7.
