// The quake map: MapLibre on the OpenFreeMap dark style. This entry is light; MapLibre itself
// is a separate chunk that loads after the first paint. The map draws quakes, and on mom's own
// screen only, her home and its radius: no other screen passes a zone.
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

export function QuakeMap(props: QuakeMapProps) {
  return (
    <figure className="map">
      <div className="map__frame">
        <Suspense fallback={<p className="map__note">Loading the map…</p>}>
          <GlMap {...props} />
        </Suspense>
      </div>
      <figcaption>
        <ul className="map__legend">
          {(["confirmed", "both", "usgs"] as const).map((status) => (
            <li key={status}>
              <StatusMark status={status} />
              {STATUS_LABEL[status]}
            </li>
          ))}
          {props.zone ? (
            <li>
              <span className="mark mark--zone" aria-hidden="true" />
              Home, {props.zone.radiusKm} km around it
            </li>
          ) : null}
          <li className="faint">Size shows magnitude</li>
        </ul>
      </figcaption>
    </figure>
  );
}
