import { expect, test } from "vitest";
import { parseRoute, routePath, withQuery } from "./index.tsx";

test("every screen has a path, and the path parses back to its route", () => {
  const routes = [
    { name: "feed" },
    { name: "line", lineId: 1 },
    { name: "mom" },
    { name: "join", lineId: 42 },
    { name: "newLine" },
  ] as const;
  expect(routes.map(routePath)).toEqual(["/", "/line/1", "/mom", "/join/42", "/family/new"]);
  for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
});

test("a trailing slash is the same route", () => {
  expect(parseRoute("/line/7/")).toEqual({ name: "line", lineId: 7 });
  expect(parseRoute("/mom/")).toEqual({ name: "mom" });
});

test("a line id is a u32 from 1 without a leading zero", () => {
  expect(parseRoute("/line/4294967295")).toEqual({ name: "line", lineId: 4_294_967_295 });
  for (const path of ["/line/0", "/line/01", "/line/4294967296", "/line/-1", "/line/1e3", "/line/abc", "/line"]) {
    expect(parseRoute(path)).toEqual({ name: "notFound" });
  }
});

test("unknown and over-long paths are not found", () => {
  for (const path of ["/nope", "/mom/extra", "/line/1/spends", "/family", "/family/new/x"]) {
    expect(parseRoute(path)).toEqual({ name: "notFound" });
  }
});

test("under a base only paths inside it are routes", () => {
  expect(parseRoute("/preview", "/preview")).toEqual({ name: "feed" });
  expect(parseRoute("/preview/", "/preview")).toEqual({ name: "feed" });
  expect(parseRoute("/preview/line/3", "/preview")).toEqual({ name: "line", lineId: 3 });
  expect(parseRoute("/previews", "/preview")).toEqual({ name: "notFound" });
  expect(parseRoute("/line/3", "/preview")).toEqual({ name: "notFound" });
});

test("screen state is set, replaced and removed in the query string", () => {
  expect(withQuery("", { days: "3" })).toBe("?days=3");
  expect(withQuery("?days=3", { quake: "us7000u78j" })).toBe("?days=3&quake=us7000u78j");
  expect(withQuery("?days=3&quake=us7000u78j", { days: "7", quake: null })).toBe("?days=7");
  expect(withQuery("?tab=spends", { tab: null })).toBe("");
  expect(withQuery("", { quake: "a b&c" })).toBe("?quake=a+b%26c");
});
