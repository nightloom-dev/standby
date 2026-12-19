// Feed JSON → Reading: encoding (quake-registry.md §3), malformed input and plausibility.
// The agreement rule and the matching are in match.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agree, fromEmsc, fromUsgs, type Reading } from "./index.ts";

const fixture = (name: "usgs" | "emsc"): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
// The fixtures were fetched at 09:26 UTC that day; every test reads as of then.
const NOW = Date.UTC(2026, 11, 19, 9, 26);

const usgsFeature = (properties: object = {}, coordinates: unknown[] = [125.4989, 5.5154, 207.319], id = "us7000u5u2") => ({
  type: "Feature",
  id,
  properties: { type: "earthquake", net: "us", time: 1_797_660_182_080, mag: 4.9, ...properties },
  geometry: { type: "Point", coordinates },
});
const emscFeature = (properties: object = {}) => ({
  type: "Feature",
  id: "20261219_0000072",
  properties: {
    unid: "20261219_0000072",
    auth: "EMSC",
    time: "2026-12-19T06:03:02.08Z",
    lat: 5.52,
    lon: 125.5,
    depth: 200.0,
    mag: 5.0,
    ...properties,
  },
});
const only = (readings: Reading[]): Reading => {
  const [reading] = readings;
  if (!reading || readings.length !== 1) throw new Error(`expected one reading, got ${readings.length}`);
  return reading;
};
const oneUsgs = (...feature: Parameters<typeof usgsFeature>) => only(fromUsgs({ features: [usgsFeature(...feature)] }, NOW));
const oneEmsc = (properties?: object) => only(fromEmsc({ features: [emscFeature(properties)] }, NOW));

describe("encoding (quake-registry.md §3)", () => {
  it("encodes a USGS feature", () => {
    expect(oneUsgs()).toEqual({
      quake_id: "us7000u5u2", feed: "usgs", source_id: "us7000u5u2", author: "us",
      time_ms: 1_797_660_182_080, lat_e6: 5_515_400, lon_e6: 125_498_900, depth_m: 207_319, mag_x10: 49,
    });
  });

  it("encodes an EMSC feature; quake_id stays empty until it is matched", () => {
    expect(oneEmsc()).toEqual({
      quake_id: "", feed: "emsc", source_id: "20261219_0000072", author: "EMSC",
      time_ms: 1_797_660_182_080, lat_e6: 5_520_000, lon_e6: 125_500_000, depth_m: 200_000, mag_x10: 50,
    });
  });

  it.each([
    [5.8123, 5_812_300],
    [-125.25, -125_250_000],
    [-5.024, -5_024_000],
    [12.3456785, 12_345_679], // the product is exactly …678.5: half goes up
    [-12.3456785, -12_345_678], // Math.round sends a negative half up as well
    [-33.0000005, -33_000_000],
    [4.0000005, 4_000_000], // the IEEE-754 product is 4000000.4999999995, not ….5
    [-1.0000005, -1_000_001], // the IEEE-754 product is -1000000.5000000001
    [-0.0000002, 0], // 0, not -0
    [180, 180_000_000],
    [-180, -180_000_000],
  ])("longitude %f° → %i", (degrees, e6) => {
    expect(oneUsgs({}, [degrees, 0, 10]).lon_e6).toBe(e6);
    expect(oneEmsc({ lon: degrees }).lon_e6).toBe(e6);
  });

  it.each([
    [36.2756, 36_275_600],
    [-60.3389, -60_338_900],
    [-12.3456785, -12_345_678],
    [-0.0000002, 0],
    [-90, -90_000_000],
  ])("latitude %f° → %i", (degrees, e6) => {
    expect(oneUsgs({}, [0, degrees, 10]).lat_e6).toBe(e6);
    expect(oneEmsc({ lat: degrees }).lat_e6).toBe(e6);
  });

  it.each([
    [4.9, 49],
    [4.25, 43], // 42.5 goes up
    [4.35, 44],
    [7, 70],
    [0, 0],
    [10, 100],
    [-0.04, 0], // 0, not the -0 of Math.round(-0.4)
  ])("magnitude %f → %i", (magnitude, x10) => {
    expect(oneUsgs({ mag: magnitude }).mag_x10).toBe(x10);
    expect(oneEmsc({ mag: magnitude }).mag_x10).toBe(x10);
  });

  it.each([
    [127.872, 127_872],
    [10, 10_000],
    [-10.0, 10_000], // absolute value: EMSC geometry carries depth as a negative height
    [35.0005, 35_001],
    [0, 0],
    [4_294_967.295, 4_294_967_295], // u32 max, the largest the registry stores
  ])("depth %f km → %i m", (km, m) => {
    expect(oneUsgs({}, [0, 0, km]).depth_m).toBe(m);
    expect(oneEmsc({ depth: km }).depth_m).toBe(m);
  });

  it.each([
    ["2026-12-19T05:42:53.0Z", 1_797_658_973_000],
    ["2026-12-19T06:03:02.08Z", 1_797_660_182_080],
    ["2026-12-18T14:20:33.848Z", 1_797_603_633_848],
    ["2026-12-13T14:50:11.89744Z", 1_797_173_411_897], // past the millisecond: dropped
    ["2026-12-19T06:03:02Z", 1_797_660_182_000],
  ])("EMSC time %s → %i ms", (time, ms) => {
    expect(oneEmsc({ time }).time_ms).toBe(ms);
  });

  it.each([
    ["us", "us"],
    ["EMSC-RTS", "EMSC_RTS"],
    ["a b.c/é𝄞", "a_b_c___"],
    ["x".repeat(40), "x".repeat(32)],
    ["", "unknown"],
    [null, "unknown"],
    [undefined, "unknown"],
  ])("author %j → %s", (agency, author) => {
    expect(oneUsgs({ net: agency }).author).toBe(author);
    expect(oneEmsc({ auth: agency }).author).toBe(author);
  });
});

describe("malformed input", () => {
  it("skips a USGS feature it cannot encode and keeps the rest", () => {
    const bad = [
      null,
      "us7000u5u2",
      {},
      usgsFeature({}, undefined, ""),
      usgsFeature({ mag: null }),
      usgsFeature({ mag: -0.3 }),
      usgsFeature({ time: "2026-12-19T06:03:02.08Z" }),
      usgsFeature({ time: 1_797_660_182_080.5 }),
      usgsFeature({}, [125.4989, 5.5154, null]),
      usgsFeature({}, [125.4989, 5.5154]),
      usgsFeature({}, [180.1, 5.5154, 10]),
      usgsFeature({}, [125.4989, -90.1, 10]),
    ];
    const readings = fromUsgs({ features: [usgsFeature(), ...bad, usgsFeature({}, undefined, "us7000u79f")] }, NOW);
    expect(readings.map((reading) => reading.quake_id)).toEqual(["us7000u5u2", "us7000u79f"]);
  });

  it("skips an EMSC feature it cannot encode and keeps the rest", () => {
    const bad = [
      null,
      { id: "20261219_0000072" },
      emscFeature({ unid: "" }),
      emscFeature({ unid: undefined }),
      emscFeature({ time: "2026-12-19T06:03:02.08" }), // no zone: would be read as local time
      emscFeature({ time: "2026-12-19T06:03:02.08+02:00" }),
      emscFeature({ time: 1_797_660_182_080 }),
      emscFeature({ time: "yesterday" }),
      emscFeature({ lat: "5.52" }),
      emscFeature({ lat: 90.5 }),
      emscFeature({ lon: -181 }),
      emscFeature({ depth: null }),
      emscFeature({ mag: -1 }),
    ];
    const readings = fromEmsc({ features: [emscFeature(), ...bad, emscFeature({ unid: "20261216_0000325" })] }, NOW);
    expect(readings.map((reading) => reading.source_id)).toEqual(["20261219_0000072", "20261216_0000325"]);
  });

  it("throws when the answer is not a feature collection", () => {
    for (const json of [null, "", [], {}, { features: {} }]) {
      expect(() => fromUsgs(json, NOW)).toThrow();
      expect(() => fromEmsc(json, NOW)).toThrow();
    }
  });
});

describe("plausibility", () => {
  const usgsIds = (...features: unknown[]) => fromUsgs({ features }, NOW).map((reading) => reading.quake_id);
  const emscIds = (...features: unknown[]) => fromEmsc({ features }, NOW).map((reading) => reading.source_id);
  const at = (ms: number) => new Date(ms).toISOString();
  const EARLIEST = Date.UTC(2000, 0, 1);
  const LATEST = NOW + 5 * 60_000;

  it("reads only USGS earthquakes", () => {
    const kinds = ["quarry blast", "explosion", "ice quake", "Earthquake", "", null, undefined];
    const others = kinds.map((type, index) => usgsFeature({ type }, undefined, `other${index}`));
    expect(usgsIds(usgsFeature(), ...others)).toEqual(["us7000u5u2"]);
  });

  it("keeps a magnitude of 0.0 to 10.0 as encoded, each end included", () => {
    // 10.05 encodes as 101 and -0.06 as -1; -0.05 encodes as 0 and is kept (see the magnitude rows above).
    expect(usgsIds(usgsFeature({ mag: 10 }, undefined, "top"), usgsFeature({ mag: 10.05 }), usgsFeature({ mag: -0.06 }))).toEqual(["top"]);
    expect(emscIds(emscFeature({ mag: 10, unid: "top" }), emscFeature({ mag: 10.05 }), emscFeature({ mag: -0.06 }))).toEqual(["top"]);
  });

  it("keeps a depth that fits the registry's u32 metres", () => {
    expect(usgsIds(usgsFeature({}, [0, 0, 4_294_967.296]), usgsFeature({}, [0, 0, -4_294_967.296]))).toEqual([]);
    expect(emscIds(emscFeature({ depth: 4_294_967.296 }))).toEqual([]);
  });

  it("keeps an origin time from 2000-01-01 UTC to 5 minutes past now, each end included", () => {
    const times = [EARLIEST - 1, EARLIEST, LATEST, LATEST + 1];
    expect(usgsIds(...times.map((time) => usgsFeature({ time }, undefined, String(time))))).toEqual([String(EARLIEST), String(LATEST)]);
    expect(emscIds(...times.map((time) => emscFeature({ time: at(time), unid: String(time) })))).toEqual([String(EARLIEST), String(LATEST)]);
  });

  it("measures the future from the `now` it is given", () => {
    const later = usgsFeature({ time: NOW + 60 * 60_000 });
    expect(fromUsgs({ features: [later] }, NOW)).toEqual([]);
    expect(fromUsgs({ features: [later] }, NOW + 55 * 60_000)).toHaveLength(1);
  });
});

describe("agreement in feed units (quake-registry.md §5)", () => {
  it("holds the limits: 60 s, 1.0° on each axis, 0.5 magnitude", () => {
    const primary = oneUsgs({ time: 1_797_660_182_080, mag: 5 }, [20, 10, 30]);
    const at = { time: "2026-12-19T06:04:02.08Z", lat: 11.0, lon: 19.0, mag: 5.5 };
    const agrees = (properties: object) => agree(primary, oneEmsc({ ...at, ...properties }));
    expect(agrees({})).toBe(true);
    expect(agrees({ mag: 4.5 })).toBe(true);
    expect(agrees({ time: "2026-12-19T06:04:02.081Z" })).toBe(false);
    expect(agrees({ lat: 11.000001 })).toBe(false);
    expect(agrees({ lon: 18.999999 })).toBe(false);
    expect(agrees({ mag: 5.6 })).toBe(false);
    expect(agrees({ mag: 4.4 })).toBe(false);
  });
});

describe("recorded feeds (fixtures)", () => {
  it("parses every event of both snapshots", () => {
    const usgsReadings = fromUsgs(fixture("usgs"), NOW);
    const emscReadings = fromEmsc(fixture("emsc"), NOW);
    expect(usgsReadings).toHaveLength(35);
    expect(emscReadings).toHaveLength(39);
    expect(usgsReadings[0]).toEqual({
      quake_id: "us7000u79f", feed: "usgs", source_id: "us7000u79f", author: "us",
      time_ms: 1_797_669_045_439, lat_e6: 36_275_600, lon_e6: 26_695_500, depth_m: 127_872, mag_x10: 46,
    });
    expect(emscReadings[0]).toEqual({
      quake_id: "", feed: "emsc", source_id: "20261219_0000072", author: "EMSC",
      time_ms: 1_797_660_182_080, lat_e6: -5_024_000, lon_e6: 130_429_000, depth_m: 10_000, mag_x10: 57,
    });
  });
});
