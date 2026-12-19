// Fixture feed for the preview entry and the tests: what GET /api/feed answers, for ten events
// shaped like the USGS and EMSC feeds of December 2026. Times are offsets from the moment the
// preview loads, so the list always reads as "the last 7 days".
import type { FeedQuake, FeedReading } from "@standby/api";

const HOUR = 3_600_000;

/** The moment every fixture time is measured from. */
export const NOW = Date.now();

/** The event that opens the fixture line today: the card the SPEC quotes. */
export const LIVE_QUAKE_ID = "us7000u7c4";
/** A real event older than the fixture line: its unlock is a replay (AC-07). */
export const REPLAY_QUAKE_ID = "us7000u5ab";
/** Both feeds have it; the registry confirms it only after the first answer was served. */
const PENDING_QUAKE_ID = "us7000u78j";

type Usgs = { id: string; hoursAgo: number; mag: number; place: string; lat: number; lon: number; depthKm: number };
type Emsc = { unid: string; mag: number; region: string; dLat: number; dLon: number; depthKm: number; lagMs: number };

function reading(usgs: Usgs): FeedReading {
  return {
    sourceId: usgs.id,
    author: "us",
    timeMs: NOW - Math.round(usgs.hoursAgo * HOUR),
    lat: usgs.lat,
    lon: usgs.lon,
    depthKm: usgs.depthKm,
    mag: usgs.mag,
    place: usgs.place,
    url: `https://earthquake.usgs.gov/earthquakes/eventpage/${usgs.id}`,
  };
}

function quake(usgs: Usgs, emsc: Emsc | null, txHash: string | null): FeedQuake {
  const primary = reading(usgs);
  return {
    quakeId: usgs.id,
    feeds: {
      usgs: primary,
      ...(emsc === null
        ? {}
        : {
            emsc: {
              sourceId: emsc.unid,
              author: "EMSC",
              timeMs: primary.timeMs + emsc.lagMs,
              lat: Number((usgs.lat + emsc.dLat).toFixed(4)),
              lon: Number((usgs.lon + emsc.dLon).toFixed(4)),
              depthKm: emsc.depthKm,
              mag: emsc.mag,
              place: emsc.region,
              url: `https://www.seismicportal.eu/eventdetails.html?unid=${emsc.unid}`,
            },
          }),
    },
    onchain: { confirmed: txHash !== null, txHash },
  };
}

const PENDING_TX = "03a27f05b3f80cf5f7eba0d53b6df3c17369733dc1d2dccbad552676f878283f";

/** The fixture feed. `settled` is false for the first answer: one event is still waiting for the registry. */
export function fixtureQuakes(settled: boolean): FeedQuake[] {
  return [
    quake(
      { id: LIVE_QUAKE_ID, hoursAgo: 2.2, mag: 4.9, place: "14 km W of Sarangani, Philippines", lat: 5.4021, lon: 125.3312, depthKm: 35 },
      { unid: "20261219_0000084", mag: 4.8, region: "MINDANAO, PHILIPPINES", dLat: -0.012, dLon: 0.021, depthKm: 40, lagMs: 2900 },
      "359eaa56000be101a2d2e8356a39cabd0b82fca9007f32f9ec78b807ec33d855",
    ),
    quake(
      { id: PENDING_QUAKE_ID, hoursAgo: 5.1, mag: 5.7, place: "252 km SE of Masohi, Indonesia", lat: -5.059, lon: 130.4188, depthKm: 10 },
      { unid: "20261219_0000072", mag: 5.7, region: "BANDA SEA", dLat: 0.035, dLon: 0.0102, depthKm: 10, lagMs: 460 },
      settled ? PENDING_TX : null,
    ),
    quake(
      { id: "us7000u78e", hoursAgo: 9.4, mag: 5.5, place: "56 km S of Champerico, Guatemala", lat: 13.7809, lon: -91.9133, depthKm: 35 },
      { unid: "20261219_0000048", mag: 5.5, region: "OFFSHORE GUATEMALA", dLat: 0.2029, dLon: 0.1395, depthKm: 45, lagMs: 2100 },
      "7441f3c10ca0f7318c595eae4dcfe088b1fde2005e819e7f1301fb4290d63889",
    ),
    quake(
      { id: "us7000u77a", hoursAgo: 15.3, mag: 4.9, place: "17 km WSW of Charikar, Afghanistan", lat: 34.9484, lon: 69.0005, depthKm: 10 },
      null,
      null,
    ),
    quake(
      { id: "us7000u727", hoursAgo: 26.5, mag: 7.1, place: "East of Hokkaido, Japan", lat: 44.0264, lon: 147.6085, depthKm: 79.744 },
      { unid: "20261218_0000201", mag: 7.0, region: "KURIL ISLANDS", dLat: -0.061, dLon: 0.087, depthKm: 82, lagMs: 1300 },
      "ae2eac4a70b683abc08e8075b2bbb7c8bcea32306cf519885bc3b034a44139e1",
    ),
    quake(
      { id: "us7000u6yx", hoursAgo: 44.2, mag: 5.9, place: "76 km SSW of Ende, Indonesia", lat: -9.4871, lon: 121.3981, depthKm: 104.467 },
      { unid: "20261217_0000163", mag: 5.8, region: "FLORES REGION, INDONESIA", dLat: 0.044, dLon: -0.031, depthKm: 100, lagMs: 3400 },
      "7e75cae234b96deeca76de25b934657aa2a19ab1fdc24f88e25921ea8d1eb325",
    ),
    quake(
      { id: "us7000u71r", hoursAgo: 54.7, mag: 4.8, place: "296 km S of Sigatoka, Fiji", lat: -20.8146, lon: 177.2728, depthKm: 10 },
      null,
      null,
    ),
    quake(
      { id: "us7000u6t1", hoursAgo: 74.1, mag: 5.1, place: "80 km N of Ruteng, Indonesia", lat: -7.8869, lon: 120.3596, depthKm: 13.121 },
      { unid: "20261216_0000097", mag: 5.0, region: "FLORES SEA", dLat: 0.018, dLon: 0.026, depthKm: 15, lagMs: 1800 },
      "512383f8bbf5c2198b83c8f9cdcae74332280619741a3e1ab3f13799b842ad6f",
    ),
    quake(
      { id: REPLAY_QUAKE_ID, hoursAgo: 124.6, mag: 5.1, place: "23 km SSE of Glan, Philippines", lat: 5.6312, lon: 125.2708, depthKm: 52.3 },
      { unid: "20261214_0000118", mag: 5.2, region: "MINDANAO, PHILIPPINES", dLat: 0.027, dLon: -0.014, depthKm: 50, lagMs: 2500 },
      "a1addcd1da81716bddd95a3e06e931b320747740cbf28a122a767c18a72a7abb",
    ),
    quake(
      { id: "us7000u6rk", hoursAgo: 147.9, mag: 5.0, place: "south of Africa", lat: -52.726, lon: 25.7779, depthKm: 10 },
      null,
      null,
    ),
  ];
}
