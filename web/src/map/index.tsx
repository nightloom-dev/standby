// The quake map: MapLibre on the OpenFreeMap positron style, muted to the page. This entry is light; MapLibre itself
// is a separate chunk that loads after the first paint. The map draws quakes and, when a screen passes a
// zone, a circle with a pin at its centre. Mom's own screen passes her home and its radius; the line screen
// passes the circle around the epicentre that opened the line, hides the pin and the legend, and says in
// its own words that home is somewhere inside. Home itself is drawn on mom's screen only (SPEC §12).
import { lazy, Suspense } from "react";
import "./map.css";
import type { QuakeMapProps, QuakeStatus } from "./types.ts";

export type { MapQuake, QuakeMapProps, QuakeStatus, Zone } from "./types.ts";

export const STATUS_LABEL: Record<QuakeStatus, string> = {
  usgs: "USGS only",
  both: "USGS + EMSC",
  confirmed: "Confirmed on-chain",
};

const GlMap = lazy(() => import("./GlMap.tsx"));

/** The marker of a status, as the map draws it. The list uses it too, so both speak one language. */
function StatusMark({ status }: { status: QuakeStatus }) {
  return <span className={`mark mark--${status}`} aria-hidden="true" />;
}

/**
 * What the marks mean; `zoneKm` adds the home circle, so pass it only where the circle is centred on home.
 * Under the map by default; a screen that floats it elsewhere passes `legend={false}`.
 */
export function MapLegend({ zoneKm }: { zoneKm?: number | undefined }) {
  return (
    <ul className="map__legend">
      {(["confirmed", "both", "usgs"] as const).map((status) => (
        <li key={status}>
          <StatusMark status={status} />
          {STATUS_LABEL[status]}
        </li>
      ))}
      {zoneKm === undefined ? null : (
        <li>
          <span className="mark mark--zone" aria-hidden="true" />
          Home, {zoneKm} km around it
        </li>
      )}
      <li className="faint">Size shows magnitude</li>
    </ul>
  );
}

export function QuakeMap({ legend = true, ...props }: QuakeMapProps) {
  return (
    <figure className="map">
      <div className="map__frame">
        <Suspense fallback={<p className="map__note">Loading the map…</p>}>
          <GlMap {...props} />
        </Suspense>
      </div>
      {legend ? (
        <figcaption>
          <MapLegend zoneKm={props.zone?.radiusKm} />
        </figcaption>
      ) : null}
    </figure>
  );
}
