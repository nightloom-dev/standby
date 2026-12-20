// The map module's types, apart from its two files that both need them.

/** How far an event got: one feed, both feeds agreeing, or confirmed by the registry. */
export type QuakeStatus = "usgs" | "both" | "confirmed";

export type MapQuake = {
  id: string;
  lat: number;
  lon: number;
  mag: number;
  status: QuakeStatus;
  /** A label card beside the marker, for the few events worth naming on the map. */
  tag?: { title: string; note: string };
};

/**
 * A circle on the map, with a pin at its centre. On mom's screen: her home and its radius. On the line
 * screen: the epicentre that opened the line and the rule's radius, home somewhere inside, the pin hidden.
 * Home itself is drawn on mom's own screen only (SPEC §12).
 */
export type Zone = { lat: number; lon: number; radiusKm: number };

export type QuakeMapProps = {
  quakes: MapQuake[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  zone?: Zone | null;
  /** A tap that is not on a quake: mom picking her home. */
  onPick?: (lat: number, lon: number) => void;
  /** Draw the status legend under the map; false when the screen shows `MapLegend` itself. */
  legend?: boolean;
};
