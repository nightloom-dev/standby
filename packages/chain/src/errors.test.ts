import { describe, expect, it } from "vitest";
import { contractErrorNames, errorText, errorTexts } from "./errors.ts";

describe("contract error texts", () => {
  it("has a text for every Error variant of line and quake-registry", () => {
    expect(contractErrorNames).toHaveLength(17);
    for (const name of contractErrorNames) expect(errorTexts).toHaveProperty(name);
  });
  it("has no text for a variant that does not exist", () => {
    expect(Object.keys(errorTexts).sort()).toEqual([...contractErrorNames].sort());
  });
  it("falls back for an unknown name", () => {
    expect(errorText("Nope")).toMatch(/refused/);
    expect(errorText("TooOld")).toBe(errorTexts.TooOld);
  });
});
