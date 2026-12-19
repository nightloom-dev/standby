// The MapLibre half of the map module, loaded lazily by index.tsx.
import {
  type ExpressionSpecification,
  type GeoJSONSource,
  Map as MapLibre,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { MapQuake, QuakeMapProps, Zone } from "./types.ts";

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
// The west Pacific rim, where the demo corridor is; closer in when mom picks her home there.
const START = { center: [132, 14] as [number, number], zoom: 1.9 };
const PICK_START = { center: [122.5, 11.5] as [number, number], zoom: 4.2 };
/** About 300 m a pixel: a home zone of tens of kilometres reads well, a street does not. */
const HOME_MAX_ZOOM = 8;
const KM_PER_DEGREE = 111.32;

// MapLibre finds its worker next to its own file, which a bundler moves; this is the bundled copy.
setWorkerUrl(workerUrl);

/** A design token as a colour string: WebGL paint cannot read `var(--accent)`. */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function toGeoJson(quakes: MapQuake[]) {
  return {
    type: "FeatureCollection" as const,
    features: quakes.map((quake) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [quake.lon, quake.lat] },
      properties: { id: quake.id, mag: quake.mag, status: quake.status },
    })),
  };
}

/** The radius around home as a 64-sided polygon, flat-earth: good to a few km at 100 km. */
function zoneGeoJson(zone: Zone | null | undefined) {
  const ring = zone
    ? Array.from({ length: 65 }, (_, step) => {
        const angle = (step / 64) * 2 * Math.PI;
        const dLat = (zone.radiusKm / KM_PER_DEGREE) * Math.sin(angle);
        const dLon = (zone.radiusKm / (KM_PER_DEGREE * Math.cos((zone.lat * Math.PI) / 180))) * Math.cos(angle);
        return [zone.lon + dLon, zone.lat + dLat];
      })
    : [];
  return {
    type: "FeatureCollection" as const,
    features: zone ? [{ type: "Feature" as const, geometry: { type: "Polygon" as const, coordinates: [ring] }, properties: {} }] : [],
  };
}

function addZoneLayers(map: MapLibre): void {
  map.addSource("zone", { type: "geojson", data: zoneGeoJson(null) });
  map.addLayer({ id: "zone-fill", type: "fill", source: "zone", paint: { "fill-color": token("--accent"), "fill-opacity": 0.1 } });
  map.addLayer({
    id: "zone-edge",
    type: "line",
    source: "zone",
    paint: { "line-color": token("--accent-hi"), "line-width": 1.5, "line-dasharray": [3, 2] },
  });
}

function addQuakeLayers(map: MapLibre): void {
  const accent = token("--accent");
  const radius: ExpressionSpecification = ["interpolate", ["linear"], ["get", "mag"], 4.5, 5, 6, 9, 7, 14, 8.5, 22];
  map.addSource("quakes", { type: "geojson", data: toGeoJson([]) });
  map.addLayer({
    id: "quake-halo",
    type: "circle",
    source: "quakes",
    filter: ["==", ["get", "status"], "confirmed"],
    paint: {
      "circle-radius": ["*", 2.4, radius],
      "circle-color": accent,
      "circle-opacity": 0.2,
      "circle-blur": 0.7,
    },
  });
  map.addLayer({
    id: "quake-dot",
    type: "circle",
    source: "quakes",
    layout: { "circle-sort-key": ["match", ["get", "status"], "confirmed", 2, "both", 1, 0] },
    paint: {
      "circle-radius": radius,
      "circle-color": ["match", ["get", "status"], "confirmed", accent, "both", token("--text"), token("--bg")],
      "circle-opacity": ["match", ["get", "status"], "usgs", 0.35, 0.95],
      "circle-stroke-color": ["match", ["get", "status"], "usgs", token("--muted"), token("--bg")],
      "circle-stroke-width": 1.5,
    },
  });
}

export default function GlMap({ quakes, selectedId, onSelect, zone, onPick }: QuakeMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const select = useRef(onSelect);
  select.current = onSelect;
  const pick = useRef(onPick);
  pick.current = onPick;
  // A map that shows or takes mom's home stops at zone level: closer tiles would tell the tile
  // server which streets she looks at.
  const start = useRef(
    zone ? { center: [zone.lon, zone.lat] as [number, number], zoom: 6, maxZoom: HOME_MAX_ZOOM } : onPick ? { ...PICK_START, maxZoom: HOME_MAX_ZOOM } : START,
  );

  useEffect(() => {
    if (!container.current) return;
    let map: MapLibre;
    try {
      map = new MapLibre({
        container: container.current,
        style: STYLE_URL,
        ...start.current,
        attributionControl: { compact: true },
        // The page scrolls past the map: one finger (or the wheel alone) must not get stuck in it.
        cooperativeGestures: true,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      // No WebGL in this browser.
      setState("failed");
      return;
    }
    let styled = false;
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    // A tile that fails later is not fatal; a style that never arrives is.
    map.on("error", () => {
      if (!styled) setState("failed");
    });
    map.once("style.load", () => {
      styled = true;
      addZoneLayers(map);
      addQuakeLayers(map);
      mapRef.current = map;
      setState("ready");
    });
    map.on("click", (event) => {
      const [hit] = map.getLayer("quake-dot") ? map.queryRenderedFeatures(event.point, { layers: ["quake-dot"] }) : [];
      const id: unknown = hit?.properties?.id;
      if (typeof id === "string") select.current(id);
      else pick.current?.(Number(event.lngLat.lat.toFixed(4)), Number(event.lngLat.lng.toFixed(4)));
    });
    map.on("mouseenter", "quake-dot", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "quake-dot", () => {
      map.getCanvas().style.cursor = "";
    });
    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (state !== "ready") return;
    mapRef.current?.getSource<GeoJSONSource>("quakes")?.setData(toGeoJson(quakes));
  }, [quakes, state]);

  const zoneLat = zone?.lat;
  const zoneLon = zone?.lon;
  const radiusKm = zone?.radiusKm;
  useEffect(() => {
    const map = mapRef.current;
    if (state !== "ready" || !map) return;
    const shown = zoneLat === undefined || zoneLon === undefined || radiusKm === undefined ? null : { lat: zoneLat, lon: zoneLon, radiusKm };
    map.getSource<GeoJSONSource>("zone")?.setData(zoneGeoJson(shown));
    if (shown === null) return;
    const dot = document.createElement("div");
    dot.className = "map__home";
    const marker = new Marker({ element: dot }).setLngLat([shown.lon, shown.lat]).addTo(map);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    map.easeTo({ center: [shown.lon, shown.lat], zoom: Math.max(map.getZoom(), 6), duration: still ? 0 : 900 });
    return () => {
      marker.remove();
    };
  }, [zoneLat, zoneLon, radiusKm, state]);

  const selected = quakes.find((quake) => quake.id === selectedId);
  const lon = selected?.lon;
  const lat = selected?.lat;
  useEffect(() => {
    const map = mapRef.current;
    if (state !== "ready" || !map || lon === undefined || lat === undefined) return;
    const ring = document.createElement("div");
    ring.className = "map__selected";
    const marker = new Marker({ element: ring }).setLngLat([lon, lat]).addTo(map);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 3.6), duration: still ? 0 : 900 });
    return () => {
      marker.remove();
    };
  }, [lon, lat, state]);

  return (
    <>
      <div ref={container} className="map__canvas" data-state={state} />
      {state === "failed" ? (
        <p className="map__note">The map could not load here. Every event is still in the list.</p>
      ) : null}
    </>
  );
}
