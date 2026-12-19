import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tickResponseSchema } from "../../../packages/api/src/index.ts";
import type { Reading } from "../quake/index.ts";
import { loadFeeds, MAX_ATTESTS_PER_TICK, sightings, tick, UpstreamError, type QuakeChain } from "./index.ts";

// The recorded feeds of server/src/quake/fixtures: 35 USGS events from 2026-12-16 23:36 to
// 2026-12-19 08:30 UTC. 34 have an agreeing EMSC reading; the newest, us7000u79f, has none.
const fixture = (name: "usgs" | "emsc"): unknown =>
  JSON.parse(readFileSync(new URL(`../quake/fixtures/${name}.json`, import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-19T09:30:00Z");
const OLDEST = "us7000u6nv";
const SECOND = "us7000u6rk";
const UNMATCHED = "us7000u79f";

type Answer = () => Response | Promise<Response>;
const json = (body: unknown): Answer => () => Response.json(body);
const down: Answer = () => Promise.reject(new TypeError("fetch failed"));

/** A fetch that records every request and answers by host: USGS or EMSC. */
function feeds(answers: { usgs?: Answer; emsc?: Answer } = {}) {
  const { usgs = json(fixture("usgs")), emsc = json(fixture("emsc")) } = answers;
  const sent: { url: URL; init: RequestInit }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    sent.push({ url, init });
    return url.hostname === "earthquake.usgs.gov" ? usgs() : emsc();
  };
  return { fetch, sent };
}

/** quake-registry in memory, threshold 2: the first reading of a feed is kept, two feeds confirm. */
function registry(options: { rejects?: (reading: Reading) => boolean; stored?: Reading[] } = {}) {
  const stored = new Map<string, Reading[]>();
  const keep = (reading: Reading) => stored.set(reading.quake_id, [...(stored.get(reading.quake_id) ?? []), reading]);
  options.stored?.forEach(keep);
  let sent = 0;
  const quakeChain = {
    status: vi.fn<QuakeChain["status"]>(async (quakeIds) => {
      const known = quakeIds.flatMap((id) => {
        const readings = stored.get(id);
        if (!readings) return [];
        const confirmed = readings.length >= 2;
        const state = { attested: readings.map(({ feed }) => feed), confirmed, txHash: confirmed ? "c".repeat(64) : null };
        return [[id, state] as const];
      });
      return new Map(known);
    }),
    attest: vi.fn<QuakeChain["attest"]>(async (reading) => {
      if (options.rejects?.(reading)) throw new Error("transaction failed");
      keep(reading);
      sent += 1;
      return sent.toString(16).padStart(64, "0");
    }),
  };
  const attests = () => quakeChain.attest.mock.calls.map(([reading]) => `${reading.quake_id} ${reading.feed}`);
  return { quakeChain, attests };
}

const run = (quakeChain: QuakeChain | null, fetch = feeds().fetch, nowMs = NOW) =>
  tick({ fetch, now: () => nowMs, quakeChain });

afterEach(() => vi.restoreAllMocks());

describe("loadFeeds", () => {
  it("asks each feed once, with a timeout and the generic client name", async () => {
    const { fetch, sent } = feeds();
    const loaded = await loadFeeds(fetch, NOW);
    expect(loaded.usgs.readings).toHaveLength(35);
    expect(loaded.emsc?.readings).toHaveLength(39);
    expect(loaded.usgs.json).toEqual(fixture("usgs"));

    expect(sent.map(({ url }) => url.href)).toEqual([
      "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson",
      // 7 days and one minute before the clock.
      "https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmag=4.0&orderby=time&limit=1000&start=2026-12-12T09:29:00",
    ]);
    for (const { init } of sent) {
      expect(new Headers(init.headers).get("user-agent")).toBe("generic-client");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("returns the USGS events alone when EMSC fails in any way", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failures: Answer[] = [down, () => new Response("busy", { status: 503 }), json({ error: "no features here" })];
    for (const emsc of failures) {
      const loaded = await loadFeeds(feeds({ emsc }).fetch, NOW);
      expect(loaded.emsc).toBeNull();
      expect(sightings(loaded, NOW, 7).filter((sighting) => sighting.emsc)).toEqual([]);
      expect(sightings(loaded, NOW, 7)).toHaveLength(35);
    }
    expect(warn).toHaveBeenCalledTimes(failures.length);
  });

  it("throws an UpstreamError when USGS fails or does not send a feature collection", async () => {
    const failures: Answer[] = [down, () => new Response("busy", { status: 503 }), json({ features: "none" })];
    for (const usgs of failures) {
      await expect(loadFeeds(feeds({ usgs }).fetch, NOW)).rejects.toThrow(UpstreamError);
    }
    await expect(loadFeeds(feeds({ usgs: failures[1] }).fetch, NOW)).rejects.toThrow("USGS feed failed: HTTP 503");
  });
});

describe("sightings", () => {
  it("keeps the USGS events of the last days, newest first, each with its agreeing EMSC reading", async () => {
    const loaded = await loadFeeds(feeds().fetch, NOW);
    const week = sightings(loaded, NOW, 7);
    expect(week).toHaveLength(35);
    expect(week[0]?.usgs.quake_id).toBe(UNMATCHED);
    expect(week.at(-1)?.usgs.quake_id).toBe(OLDEST);
    expect(week.filter((sighting) => sighting.emsc).map(({ usgs }) => usgs.quake_id)).not.toContain(UNMATCHED);
    expect(week.filter((sighting) => sighting.emsc)).toHaveLength(34);
    // Ready to attest: the EMSC reading carries the USGS id.
    expect(week.at(-1)?.emsc).toMatchObject({ quake_id: OLDEST, feed: "emsc", source_id: "20261216_0000325" });

    // 20 events are at or after 2026-12-18 09:30 UTC.
    expect(sightings(loaded, NOW, 1)).toHaveLength(20);
    expect(sightings(loaded, NOW, 1).every(({ usgs }) => usgs.time_ms >= NOW - 86_400_000)).toBe(true);
  });

  it("pairs EMSC the same way for 1 day and for 7: a shared reading stays with its older, closer rival", () => {
    const reading = (quake_id: string, feed: "usgs" | "emsc", time_ms: number): Reading => ({
      quake_id, feed, source_id: quake_id || "emsc-1", author: feed, time_ms,
      lat_e6: 5_515_400, lon_e6: 125_498_900, depth_m: 10_000, mag_x10: 49,
    });
    const recent = reading("recent", "usgs", NOW - 86_400_000 + 20_000); // inside 1 day
    const rival = reading("rival", "usgs", NOW - 86_400_000 - 20_000); // older than 1 day
    const shared = reading("", "emsc", rival.time_ms + 5_000); // agrees with both, closer to the rival
    const loaded = { usgs: { json: null, readings: [recent, rival] }, emsc: { json: null, readings: [shared] } };
    const pairing = (days: number) => new Map(sightings(loaded, NOW, days).map(({ usgs, emsc }) => [usgs.quake_id, emsc?.source_id]));
    const day = pairing(1);
    const week = pairing(7);
    expect([...day.keys()]).toEqual(["recent"]);
    for (const [quakeId, emsc] of day) expect(emsc).toBe(week.get(quakeId));
    expect(week).toEqual(new Map([["recent", undefined], ["rival", "emsc-1"]]));
  });
});

describe("tick", () => {
  it("attests the USGS reading, then the agreeing EMSC one, oldest event first and bounded", async () => {
    const { quakeChain, attests } = registry();
    const answer = tickResponseSchema.parse(await run(quakeChain));

    expect(MAX_ATTESTS_PER_TICK).toBe(4);
    expect(attests()).toEqual([`${OLDEST} usgs`, `${OLDEST} emsc`, `${SECOND} usgs`, `${SECOND} emsc`]);
    expect(answer).toEqual({
      attested: [
        { quakeId: OLDEST, feed: "usgs", txHash: "1".padStart(64, "0") },
        { quakeId: OLDEST, feed: "emsc", txHash: "2".padStart(64, "0") },
        { quakeId: SECOND, feed: "usgs", txHash: "3".padStart(64, "0") },
        { quakeId: SECOND, feed: "emsc", txHash: "4".padStart(64, "0") },
      ],
      confirmed: [OLDEST, SECOND],
      failed: [],
    });
    // What goes on chain is the encoded reading, under the USGS id for both feeds.
    expect(quakeChain.attest.mock.calls[1]?.[0]).toEqual({
      quake_id: OLDEST, feed: "emsc", source_id: "20261216_0000325", author: "EMSC",
      time_ms: Date.parse("2026-12-16T23:36:58.2Z"), lat_e6: 59_343_300, lon_e6: 164_014_300, depth_m: 2_300, mag_x10: 49,
    });
  });

  it("is idempotent: repeated ticks attest every reading once, then nothing", async () => {
    const { quakeChain, attests } = registry();
    const confirmed: string[] = [];
    for (let ticks = 1; ; ticks += 1) {
      const sentBefore = quakeChain.attest.mock.calls.length;
      const answer = await run(quakeChain);
      expect(quakeChain.attest.mock.calls.length - sentBefore).toBeLessThanOrEqual(MAX_ATTESTS_PER_TICK);
      confirmed.push(...answer.confirmed);
      if (answer.attested.length === 0) break;
      expect(ticks).toBeLessThan(30);
    }
    // 35 USGS readings and 34 EMSC ones, none twice.
    expect(attests()).toHaveLength(69);
    expect(new Set(attests()).size).toBe(69);
    expect(confirmed).toHaveLength(34);
    // A USGS-only event is attested and stays unconfirmed (AC-02).
    expect(attests()).toContain(`${UNMATCHED} usgs`);
    expect(confirmed).not.toContain(UNMATCHED);

    quakeChain.status.mockClear();
    expect(await run(quakeChain)).toEqual({ attested: [], confirmed: [], failed: [] });
    expect(attests()).toHaveLength(69);
    expect(quakeChain.status).toHaveBeenCalledTimes(1);
  });

  it("sends only what the registry does not store yet", async () => {
    const [oldest] = sightings(await loadFeeds(feeds().fetch, NOW), NOW, 7).slice(-1);
    if (!oldest) throw new Error("the fixture has no events");
    const { quakeChain, attests } = registry({ stored: [oldest.usgs] });
    const answer = await run(quakeChain);
    expect(attests()).toEqual([`${OLDEST} emsc`, `${SECOND} usgs`, `${SECOND} emsc`, "us7000u6rt usgs"]);
    expect(answer.confirmed).toEqual([OLDEST, SECOND]);
  });

  it("reports a failed attestation and goes on with the other events", async () => {
    const usgsFails = registry({ rejects: (reading) => reading.quake_id === OLDEST && reading.feed === "usgs" });
    expect(await run(usgsFails.quakeChain)).toEqual({
      attested: [expect.objectContaining({ quakeId: SECOND, feed: "usgs" }), expect.objectContaining({ quakeId: SECOND, feed: "emsc" })],
      confirmed: [SECOND],
      failed: [{ quakeId: OLDEST, feed: "usgs", message: "transaction failed" }],
    });
    // The EMSC reading is not sent under a USGS reading that has just failed.
    expect(usgsFails.attests()).toEqual([`${OLDEST} usgs`, `${SECOND} usgs`, `${SECOND} emsc`]);

    const emscFails = registry({ rejects: (reading) => reading.quake_id === OLDEST && reading.feed === "emsc" });
    const answer = await run(emscFails.quakeChain);
    expect(answer.attested.map(({ quakeId, feed }) => `${quakeId} ${feed}`)).toEqual([`${OLDEST} usgs`, `${SECOND} usgs`, `${SECOND} emsc`]);
    expect(answer.confirmed).toEqual([SECOND]);
    expect(answer.failed).toEqual([{ quakeId: OLDEST, feed: "emsc", message: "transaction failed" }]);
  });

  it("leaves events older than 7 days alone", async () => {
    const { quakeChain, attests } = registry();
    // One millisecond after the oldest event (2026-12-16 23:36:59.391 UTC) left the window.
    await run(quakeChain, feeds().fetch, 1_797_464_219_391 + 7 * 86_400_000 + 1);
    expect(attests()[0]).toBe(`${SECOND} usgs`);
    expect(attests().join()).not.toContain(OLDEST);
  });

  it("attests the USGS readings alone while EMSC is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { quakeChain, attests } = registry();
    const answer = await run(quakeChain, feeds({ emsc: down }).fetch);
    expect(attests()).toEqual([`${OLDEST} usgs`, `${SECOND} usgs`, "us7000u6rt usgs", "us7000u6s0 usgs"]);
    expect(answer.confirmed).toEqual([]);
  });

  it("throws an UpstreamError and attests nothing when USGS or the registry read fails", async () => {
    const usgsDown = registry();
    await expect(run(usgsDown.quakeChain, feeds({ usgs: down }).fetch)).rejects.toThrow(UpstreamError);
    expect(usgsDown.quakeChain.status).not.toHaveBeenCalled();

    const rpcDown = registry();
    rpcDown.quakeChain.status.mockRejectedValue(new Error("RPC answered HTTP 503"));
    await expect(run(rpcDown.quakeChain)).rejects.toThrow("quake-registry read failed: RPC answered HTTP 503");
    expect(rpcDown.quakeChain.attest).not.toHaveBeenCalled();
  });

  it("throws an UpstreamError before any request while no registry is deployed", async () => {
    const { fetch, sent } = feeds();
    await expect(run(null, fetch)).rejects.toThrow(new UpstreamError("quake-registry is not deployed"));
    expect(sent).toEqual([]);
  });
});
