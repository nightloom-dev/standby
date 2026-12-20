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

/** Mom's home and the radius around it. Only her own screen passes it (SPEC §12). */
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
