// The agreement rule of quake-registry.md §5 and the one-to-one pairing of USGS and EMSC readings.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agree, fromEmsc, fromUsgs, matchEmsc, type Reading } from "./index.ts";

const fixture = (name: "usgs" | "emsc"): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const NOW = Date.UTC(2026, 11, 19, 9, 26); // when the fixtures were fetched

const usgs: Reading = {
  quake_id: "us7000u5u2", feed: "usgs", source_id: "us7000u5u2", author: "us",
  time_ms: 1_797_660_182_080, lat_e6: 5_515_400, lon_e6: 125_498_900, depth_m: 207_319, mag_x10: 49,
};
const emsc = (changes: Partial<Reading> = {}): Reading => ({
  ...usgs,
  quake_id: "",
  feed: "emsc",
  source_id: "20261219_0000072",
  author: "EMSC",
  ...changes,
});

describe("agree (quake-registry.md §5)", () => {
  it.each([
    ["time_ms", 60_000],
    ["lat_e6", 1_000_000],
    ["lon_e6", 1_000_000],
    ["mag_x10", 5],
  ] as const)("%s: agrees at ±%i and not one unit past it", (field, limit) => {
    for (const sign of [1, -1]) {
      const atLimit = emsc({ [field]: usgs[field] + sign * limit });
      const pastLimit = emsc({ [field]: usgs[field] + sign * (limit + 1) });
      expect(agree(usgs, atLimit)).toBe(true);
      expect(agree(atLimit, usgs)).toBe(true);
      expect(agree(usgs, pastLimit)).toBe(false);
      expect(agree(pastLimit, usgs)).toBe(false);
    }
  });

  it("agrees with all four differences at their limits at once", () => {
    const atEveryLimit = emsc({
      time_ms: usgs.time_ms - 60_000,
      lat_e6: usgs.lat_e6 + 1_000_000,
      lon_e6: usgs.lon_e6 - 1_000_000,
      mag_x10: usgs.mag_x10 + 5,
    });
    expect(agree(usgs, atEveryLimit)).toBe(true);
  });

  it("does not compare depth, author or source_id", () => {
    expect(agree(usgs, emsc({ depth_m: 0, author: "NEIC", source_id: "20261216_0000325" }))).toBe(true);
  });

  it("does not wrap longitude at the antimeridian", () => {
    const east = emsc({ lon_e6: 179_900_000 });
    const west = emsc({ lon_e6: -179_900_000 });
    expect(agree(east, west)).toBe(false);
  });
});

describe("matchEmsc", () => {
  const one = (candidates: Reading[]) => matchEmsc([usgs], candidates)[0];

  it("returns the agreeing reading under the USGS id and leaves the candidates as they were", () => {
    const candidates = [emsc({ mag_x10: 60 }), emsc({ time_ms: usgs.time_ms + 4_000 })];
    const before = structuredClone(candidates);
    expect(matchEmsc([usgs], candidates)).toEqual([{ ...candidates[1], quake_id: "us7000u5u2" }]);
    expect(candidates).toEqual(before);
  });

  it("answers in the order of the USGS readings, undefined where nothing agrees", () => {
    expect(matchEmsc([], [emsc()])).toEqual([]);
    expect(matchEmsc([usgs], [])).toEqual([undefined]);
    const none = [emsc({ time_ms: usgs.time_ms + 60_001 }), emsc({ lat_e6: usgs.lat_e6 - 1_000_001 })];
    expect(matchEmsc([usgs], none)).toEqual([undefined]);
    const later = { ...usgs, quake_id: "later", time_ms: usgs.time_ms + 600_000 };
    const forLater = emsc({ source_id: "forLater", time_ms: later.time_ms });
    expect(matchEmsc([usgs, later], [forLater]).map((match) => match?.quake_id)).toEqual([undefined, "later"]);
  });

  it("prefers the closest in time, even when another is closer in distance", () => {
    const near = emsc({ source_id: "near", time_ms: usgs.time_ms + 5_000 });
    const soon = emsc({ source_id: "soon", time_ms: usgs.time_ms - 2_000, lat_e6: usgs.lat_e6 + 900_000 });
    expect(one([near, soon])?.source_id).toBe("soon");
    expect(one([soon, near])?.source_id).toBe("soon");
  });

  it("at the same time gap prefers the closest in distance, then the earlier candidate", () => {
    const far = emsc({ source_id: "far", time_ms: usgs.time_ms + 3_000, lat_e6: usgs.lat_e6 + 300_000 });
    const near = emsc({ source_id: "near", time_ms: usgs.time_ms - 3_000, lon_e6: usgs.lon_e6 - 200_000 });
    const twin = { ...near, source_id: "twin" };
    expect(one([far, near, twin])?.source_id).toBe("near");
    expect(one([twin, far, near])?.source_id).toBe("twin");
  });

  it("ignores a closer candidate that does not agree", () => {
    const disagrees = emsc({ source_id: "disagrees", mag_x10: usgs.mag_x10 + 6 });
    const agrees = emsc({ source_id: "agrees", time_ms: usgs.time_ms + 50_000 });
    expect(one([disagrees, agrees])?.source_id).toBe("agrees");
  });

  it("gives one EMSC reading to one USGS event only: the closest in time", () => {
    const first = { ...usgs, quake_id: "first", time_ms: usgs.time_ms - 10_000 };
    const second = { ...usgs, quake_id: "second", time_ms: usgs.time_ms + 4_000 };
    const shared = emsc({ source_id: "shared" });
    for (const order of [[first, second], [second, first]]) {
      const matches = matchEmsc(order, [shared]);
      expect(matches.filter((match) => match !== undefined)).toEqual([{ ...shared, quake_id: "second" }]);
    }
    // The event that lost the shared reading still takes the next one that agrees with it.
    const spare = emsc({ source_id: "spare", time_ms: first.time_ms + 30_000 });
    expect(matchEmsc([first, second], [shared, spare]).map((match) => match?.source_id)).toEqual(["spare", "shared"]);
  });

  it("pairs an EMSC id listed twice in one answer with one event only", () => {
    const first = { ...usgs, quake_id: "first", time_ms: usgs.time_ms - 10_000 };
    const second = { ...usgs, quake_id: "second", time_ms: usgs.time_ms + 10_000 };
    // The same EMSC event twice, each copy nearest to a different USGS event.
    const copies = [emsc({ source_id: "twice", time_ms: first.time_ms }), emsc({ source_id: "twice", time_ms: second.time_ms })];
    const matches = matchEmsc([first, second], copies);
    expect(matches.filter((match) => match !== undefined)).toEqual([{ ...copies[0], quake_id: "first" }]);
  });

  it("at the same time gap gives the shared reading to the closer event, then to the earlier one", () => {
    const north = { ...usgs, quake_id: "north", lat_e6: usgs.lat_e6 + 400_000 };
    const south = { ...usgs, quake_id: "south", lat_e6: usgs.lat_e6 - 100_000 };
    const shared = emsc({ source_id: "shared" });
    expect(matchEmsc([north, south], [shared]).map((match) => match?.quake_id)).toEqual([undefined, "south"]);
    const twin = { ...south, quake_id: "twin" };
    expect(matchEmsc([twin, south], [shared]).map((match) => match?.quake_id)).toEqual(["twin", undefined]);
  });
});

describe("recorded feeds (fixtures)", () => {
  const usgsReadings = fromUsgs(fixture("usgs"), NOW);
  const emscReadings = fromEmsc(fixture("emsc"), NOW);

  it("finds an agreeing EMSC reading for most USGS events, each EMSC reading used once", () => {
    const matches = matchEmsc(usgsReadings, emscReadings).flatMap((match) => match ?? []);
    console.log(`quake fixtures: ${matches.length} of ${usgsReadings.length} USGS events have an agreeing EMSC reading`);
    expect(matches.length / usgsReadings.length).toBeGreaterThanOrEqual(0.8);
    expect(new Set(matches.map((match) => match.source_id)).size).toBe(matches.length);
    for (const match of matches) {
      const primary = usgsReadings.find((reading) => reading.quake_id === match.quake_id);
      expect(primary && agree(primary, match)).toBe(true);
    }
  });
});
