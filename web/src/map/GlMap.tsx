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

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
// The west Pacific rim, where the demo corridor is, out to Tonga and the Kermadecs; closer in when
// mom picks her home there.
const START = { center: [155, -6] as [number, number], zoom: window.innerWidth < 760 ? 1.2 : 2.2 };
const PICK_START = { center: [122.5, 11.5] as [number, number], zoom: 4.2 };
/** About 300 m a pixel: a home zone of tens of kilometres reads well, a street does not. */
const HOME_MAX_ZOOM = 8;
const KM_PER_DEGREE = 111.32;

// MapLibre finds its worker next to its own file, which a bundler moves; this is the bundled copy.
setWorkerUrl(workerUrl);

const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

/** A design token as an rgba() string: WebGL paint reads neither `var(--accent)` nor oklch(). */
function token(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!swatch) return value;
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = value;
  swatch.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = swatch.getImageData(0, 0, 1, 1).data;
  return `rgba(${red}, ${green}, ${blue}, ${(alpha ?? 255) / 255})`;
}

/** Positron, muted into the page's neutrals: land (any background layer) is the page, water a shade under it. */
function recolour(map: MapLibre): void {
  for (const { id, type } of map.getStyle().layers) {
    if (type === "background") map.setPaintProperty(id, "background-color", token("--bg"));
  }
  if (map.getLayer("water")) map.setPaintProperty("water", "fill-color", token("--line"));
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
  map.addLayer({ id: "zone-fill", type: "fill", source: "zone", paint: { "fill-color": token("--text"), "fill-opacity": 0.05 } });
  map.addLayer({
    id: "zone-edge",
    type: "line",
    source: "zone",
    paint: { "line-color": token("--text"), "line-width": 1.5, "line-dasharray": [3, 2] },
  });
}

/** Size is magnitude; a confirmed event is the one amber disc, large at any magnitude. */
function addQuakeLayers(map: MapLibre): void {
  const accent = token("--accent");
  const ink = token("--text");
  const radius: ExpressionSpecification = ["interpolate", ["linear"], ["get", "mag"], 4.5, 5, 6, 10, 7.5, 16, 8.5, 22];
  map.addSource("quakes", { type: "geojson", data: toGeoJson([]) });
  map.addLayer({
    id: "quake-halo",
    type: "circle",
    source: "quakes",
    filter: ["==", ["get", "status"], "confirmed"],
    paint: { "circle-radius": 22, "circle-color": accent, "circle-opacity": 0.28 },
  });
  map.addLayer({
    id: "quake-dot",
    type: "circle",
    source: "quakes",
    layout: { "circle-sort-key": ["match", ["get", "status"], "confirmed", 2, "both", 1, 0] },
    paint: {
      "circle-radius": ["match", ["get", "status"], "confirmed", 16, radius],
      "circle-color": ["match", ["get", "status"], "confirmed", accent, "both", ink, "rgba(0, 0, 0, 0)"],
      "circle-opacity": ["match", ["get", "status"], "both", 0.85, 1],
      "circle-stroke-color": ["match", ["get", "status"], "confirmed", ink, "both", token("--surface"), token("--faint")],
      "circle-stroke-width": ["match", ["get", "status"], "confirmed", 2, 1.5],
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
      recolour(map);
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

  // A tag beside each event that carries one: the list says the same, so the tag is hidden from
  // assistive technology.
  useEffect(() => {
    const map = mapRef.current;
    if (state !== "ready" || !map) return;
    const tags = quakes.flatMap((quake) => {
      if (!quake.tag) return [];
      const element = document.createElement("div");
      element.className = "map__float map__tag";
      element.setAttribute("aria-hidden", "true");
      const title = document.createElement("b");
      title.textContent = quake.tag.title;
      const note = document.createElement("span");
      note.textContent = quake.tag.note;
      element.append(title, note);
      // On the side of the marker with more room, so the card is not cut by the map's edge. The
      // marker shows the world copy nearest the centre, so measure that copy too.
      const near = quake.lon + 360 * Math.round((map.getCenter().lng - quake.lon) / 360);
      const right = map.project([near, quake.lat]).x > map.getContainer().clientWidth / 2;
      const marker = new Marker({ element, anchor: right ? "right" : "left", offset: [right ? -26 : 26, 0] });
      return [marker.setLngLat([quake.lon, quake.lat]).addTo(map)];
    });
    return () => {
      for (const tag of tags) tag.remove();
    };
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
