import { describe, expect, it } from "vitest";
import { deviceZone } from "./zone.ts";

// General Santos; 0.89 degrees of latitude is just under 100 km (8983 µdeg per km).
const home = { latE6: 6_116_400, lonE6: 125_171_600, salt: 7n };

describe("the home on this device", () => {
  it("measures the radius from the epicentre", () => {
    expect(deviceZone.inZone(home, { latE6: home.latE6 + 890_000, lonE6: home.lonE6 }, 100)).toBe(true);
    expect(deviceZone.inZone(home, { latE6: home.latE6 + 910_000, lonE6: home.lonE6 }, 100)).toBe(false);
  });

  it("goes the short way across the antimeridian", () => {
    expect(deviceZone.inZone({ latE6: 0, lonE6: 179_900_000, salt: 1n }, { latE6: 0, lonE6: -179_900_000 }, 100)).toBe(true);
  });

  it("commits 32 zero bytes, so nothing about the home goes on-chain", () => {
    expect(deviceZone.commitHome(home)).toEqual(new Uint8Array(32));
  });
});
