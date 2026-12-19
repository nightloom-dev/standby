import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { feedResponseSchema } from "../../../packages/api/src/index.ts";
import { UpstreamError, type QuakeChain, type QuakeStatus } from "../watch/index.ts";
import { createFeed } from "./index.ts";

// The recorded feeds of server/src/quake/fixtures: 35 USGS events from 2026-12-16 23:36 to
// 2026-12-19 08:30 UTC. 34 have an agreeing EMSC reading; the newest, us7000u79f, has none.
type Feature = { id: string; properties: Record<string, unknown>; geometry: unknown };
const fixture = (name: "usgs" | "emsc"): { features: Feature[] } =>
  JSON.parse(readFileSync(new URL(`../quake/fixtures/${name}.json`, import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-19T09:30:00Z");
const OLDEST = "us7000u6nv";
const UNMATCHED = "us7000u79f";
const TX_HASH = "ab".repeat(32);

type Answer = () => Response | Promise<Response>;
const json = (body: unknown): Answer => () => Response.json(body);
const down: Answer = () => Promise.reject(new TypeError("fetch failed"));

function setup(options: { usgs?: Answer; emsc?: Answer; status?: [string, QuakeStatus][] | null } = {}) {
  const answers = { usgs: options.usgs ?? json(fixture("usgs")), emsc: options.emsc ?? json(fixture("emsc")) };
  const clock = { nowMs: NOW };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
    new URL(String(input)).hostname === "earthquake.usgs.gov" ? answers.usgs() : answers.emsc(),
  );
  const status = vi.fn<QuakeChain["status"]>(async () => new Map(options.status ?? []));
  const attest = vi.fn<QuakeChain["attest"]>();
  const quakeChain = options.status === null ? null : { status, attest };
  return { feed: createFeed({ fetch, now: () => clock.nowMs, quakeChain }), fetch, status, attest, clock, answers };
}

afterEach(() => vi.restoreAllMocks());

describe("feed", () => {
  it("lists one quake per USGS event of the last days, newest first", async () => {
    const { feed } = setup();
    const week = feedResponseSchema.parse(await feed(7));
    expect(week.quakes).toHaveLength(35);
    expect(week.quakes.map(({ quakeId }) => quakeId)).toEqual(fixture("usgs").features.map(({ id }) => id));

    const day = feedResponseSchema.parse(await feed(1));
    const expected = fixture("usgs").features.filter(({ properties }) => Number(properties.time) >= NOW - 86_400_000);
    expect(expected).toHaveLength(20);
    expect(day.quakes.map(({ quakeId }) => quakeId)).toEqual(expected.map(({ id }) => id));
  });

  it("has `emsc` only where an EMSC reading agrees with the USGS one", async () => {
    const { quakes } = await setup().feed(7);
    const without = quakes.filter((quake) => !("emsc" in quake.feeds));
    expect(without.map(({ quakeId }) => quakeId)).toEqual([UNMATCHED]);
    expect(quakes.filter((quake) => quake.feeds.emsc)).toHaveLength(34);
  });

  it("shows the feeds' own values, not the fixed-point ones", async () => {
    const { quakes } = await setup().feed(7);
    expect(quakes.find(({ quakeId }) => quakeId === OLDEST)?.feeds).toEqual({
      usgs: {
        sourceId: OLDEST, author: "us", timeMs: 1_797_464_219_391,
        lat: 59.4585, lon: 163.9458, depthKm: 10, mag: 4.9,
        place: "55 km ENE of Ossora, Russia",
        url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000u6nv",
      },
      emsc: {
        sourceId: "20261216_0000325", author: "EMSC", timeMs: Date.parse("2026-12-16T23:36:58.2Z"),
        lat: 59.3433, lon: 164.0143, depthKm: 2.3, mag: 4.9,
        place: "KAMCHATKA PENINSULA, RUSSIA",
        url: "https://www.seismicportal.eu/eventdetails.html?unid=20261216_0000325",
      },
    });
    // 127.872 km would be 127_872 m on chain; a value with more digits must come through whole.
    expect(quakes[0]?.feeds.usgs).toMatchObject({ lat: 36.2756, lon: 26.6955, depthKm: 127.872, mag: 4.6 });
  });

  it("merges the registry's state by quake id", async () => {
    const { feed, status, attest } = setup({
      status: [
        [OLDEST, { attested: ["usgs", "emsc"], confirmed: true, txHash: TX_HASH }],
        [UNMATCHED, { attested: ["usgs"], confirmed: false, txHash: null }],
      ],
    });
    const { quakes } = feedResponseSchema.parse(await feed(7));
    expect(status).toHaveBeenCalledWith(quakes.map(({ quakeId }) => quakeId));
    const onchain = Object.fromEntries(quakes.map((quake) => [quake.quakeId, quake.onchain]));
    expect(onchain[OLDEST]).toEqual({ confirmed: true, txHash: TX_HASH });
    expect(onchain[UNMATCHED]).toEqual({ confirmed: false, txHash: null });
    // An id the registry does not know.
    expect(onchain.us7000u6rk).toEqual({ confirmed: false, txHash: null });
    expect(attest).not.toHaveBeenCalled();
  });

  it("shows every quake as not confirmed while no registry is deployed", async () => {
    const { quakes } = await setup({ status: null }).feed(7);
    expect(quakes).toHaveLength(35);
    expect(quakes.every(({ onchain }) => !onchain.confirmed && onchain.txHash === null)).toBe(true);
  });

  it("lists the USGS events without `emsc` while EMSC is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { quakes } = feedResponseSchema.parse(await setup({ emsc: down }).feed(7));
    expect(quakes).toHaveLength(35);
    expect(quakes.some((quake) => "emsc" in quake.feeds)).toBe(false);
  });

  it("throws an UpstreamError when USGS or the registry read fails", async () => {
    await expect(setup({ usgs: down }).feed(7)).rejects.toThrow(UpstreamError);
    await expect(setup({ usgs: () => new Response("busy", { status: 503 }) }).feed(7)).rejects.toThrow(UpstreamError);

    const { feed, status } = setup();
    status.mockRejectedValue(new Error("RPC answered HTTP 503"));
    await expect(feed(7)).rejects.toThrow(new UpstreamError("quake-registry read failed: RPC answered HTTP 503"));
  });

  it("asks the feeds again only after 60 s; the registry is read every time", async () => {
    const { feed, fetch, status, clock } = setup();
    await feed(7);
    expect(fetch).toHaveBeenCalledTimes(2);

    clock.nowMs = NOW + 59_999;
    expect((await feed(1)).quakes).toHaveLength(20);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledTimes(2);

    clock.nowMs = NOW + 60_000;
    await feed(7);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("does not cache a failed load", async () => {
    const { feed, fetch, answers } = setup({ usgs: down });
    await expect(feed(7)).rejects.toThrow(UpstreamError);
    answers.usgs = json(fixture("usgs"));
    expect((await feed(7)).quakes).toHaveLength(35);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("shows a missing place as empty and leaves out an event whose page is not an http(s) link", async () => {
    const [first, second, third] = fixture("usgs").features;
    if (!first || !second || !third) throw new Error("the fixture is too short");
    const usgs = {
      features: [
        { ...first, properties: { ...first.properties, place: null } },
        { ...second, properties: { ...second.properties, url: "javascript:alert(1)" } },
        third,
      ],
    };
    const { quakes } = feedResponseSchema.parse(await setup({ usgs: json(usgs) }).feed(7));
    expect(quakes.map(({ quakeId }) => quakeId)).toEqual([first.id, third.id]);
    expect(quakes[0]?.feeds.usgs.place).toBe("");
  });
});
