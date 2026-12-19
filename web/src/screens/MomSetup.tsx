// Mom's setup, after her wallet: her home on this phone, a line from the family, and the home
// linked to that line. Coordinates and salt stay on the device; only the commitment is sent.
import type { FeedQuake } from "@standby/api";
import { Copy, Link2, MapPin, Users } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { type MapQuake, QuakeMap } from "../map/index.tsx";
import { type Home, usePorts, type Wallet } from "../ports.ts";
import { useRouter } from "../router/index.tsx";
import { Button, Card, Field, StepTitle, useToast } from "../ui/index.ts";
import { statusOf } from "./FeedList.tsx";
import { ActionError, useAction } from "./load.tsx";
import { SignedInAs } from "./session.tsx";

/** The radius drawn while mom picks a home before any line says its own. */
const DEFAULT_RADIUS_KM = 100;

export function markersOf(feed: FeedQuake[]): MapQuake[] {
  return feed.map((quake) => ({
    id: quake.quakeId,
    lat: quake.feeds.usgs.lat,
    lon: quake.feeds.usgs.lon,
    mag: quake.feeds.usgs.mag,
    status: statusOf(quake),
  }));
}

/** Degrees as typed ("6.1164") in microdegrees, or null outside ±`limit` or with more than six decimals. */
function microdegrees(text: string, limit: number): number | null {
  if (!/^-?\d{1,3}(\.\d{1,6})?$/.test(text)) return null;
  const value = Math.round(Number(text) * 1e6);
  return Math.abs(value) <= limit * 1e6 ? value : null;
}

export function HomeStep({ feed, radiusKm, onSaved }: { feed: FeedQuake[]; radiusKm: number | null; onSaved: () => void }) {
  const ports = usePorts();
  const { busy, error, run } = useAction();
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [tried, setTried] = useState(false);
  const latE6 = microdegrees(lat, 90);
  const lonE6 = microdegrees(lon, 180);
  const markers = useMemo(() => markersOf(feed), [feed]);

  const save = (event: FormEvent): void => {
    event.preventDefault();
    setTried(true);
    if (latE6 === null || lonE6 === null) return;
    run(async () => {
      await ports.home.save({ latE6, lonE6, salt: ports.zone.randomSalt() });
      onSaved();
    });
  };

  return (
    <div className="duo">
      <Card className="step">
        <span className="step__icon" aria-hidden="true">
          <MapPin size={22} />
        </span>
        <StepTitle>Tap your home</StepTitle>
        <p className="muted">
          Tap the map where you live, or type its coordinates. They stay on this phone: only a commitment to them
          goes on-chain, and no other screen ever shows them.
        </p>
        <form className="home-form" onSubmit={save} noValidate>
          <Field
            label="Latitude"
            inputMode="decimal"
            autoComplete="off"
            placeholder="6.1164"
            value={lat}
            onChange={(event) => setLat(event.target.value.trim())}
            hint="Degrees north, −90 to 90."
            error={tried && latE6 === null ? "Degrees north, −90 to 90, up to six decimals." : null}
          />
          <Field
            label="Longitude"
            inputMode="decimal"
            autoComplete="off"
            placeholder="125.1716"
            value={lon}
            onChange={(event) => setLon(event.target.value.trim())}
            hint="Degrees east, −180 to 180."
            error={tried && lonE6 === null ? "Degrees east, −180 to 180, up to six decimals." : null}
          />
          {error === null ? null : <ActionError error={error} />}
          <Button type="submit" tone="primary" busy={busy}>
            <MapPin size={16} aria-hidden="true" />
            Save home on this phone
          </Button>
        </form>
      </Card>
      <QuakeMap
        quakes={markers}
        selectedId={null}
        onSelect={() => undefined}
        zone={latE6 === null || lonE6 === null ? null : { lat: latE6 / 1e6, lon: lonE6 / 1e6, radiusKm: radiusKm ?? DEFAULT_RADIUS_KM }}
        onPick={(pickedLat, pickedLon) => {
          setLat(String(pickedLat));
          setLon(String(pickedLon));
        }}
      />
    </div>
  );
}

export function NoLine({ wallet }: { wallet: Wallet }) {
  const { href } = useRouter();
  const toast = useToast();
  const link = new URL(href({ name: "newLine" }, { recipient: wallet.address }), window.location.origin).href;
  const copy = (): void => {
    navigator.clipboard.writeText(link).then(
      () => toast({ tone: "ok", title: "Link copied", body: "Send it to your family." }),
      () => toast({ tone: "warn", title: "Copying is blocked here", body: "Select the link and copy it by hand." }),
    );
  };
  return (
    <Card className="step">
      <span className="step__icon" aria-hidden="true">
        <Users size={22} />
      </span>
      <StepTitle>No family line yet</StepTitle>
      <p className="muted">
        Send this link to your family. One of them opens a line for your wallet; the others join it, each with a cap
        in their own currency.
      </p>
      <div className="copy-link">
        <span className="mono">{link}</span>
        <Button small onClick={copy}>
          <Copy size={14} aria-hidden="true" />
          Copy link
        </Button>
      </div>
      <SignedInAs wallet={wallet} />
    </Card>
  );
}

export function LinkHome({
  lineId,
  replaces,
  home,
  onLinked,
}: {
  lineId: number;
  /** The line already holds a home from another device. */
  replaces: boolean;
  home: Home;
  onLinked: () => void;
}) {
  const ports = usePorts();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const link = () =>
    run(async () => {
      await ports.wallet.signAndSubmit({ fn: "set_home", lineId, commitment: ports.zone.commitHome(home) });
      toast({ tone: "ok", title: "Home linked", body: `Line #${lineId} now opens for quakes near this home.` });
      onLinked();
    });
  return (
    <Card className="step">
      <span className="step__icon" aria-hidden="true">
        <Link2 size={22} />
      </span>
      <StepTitle>Link your home to line #{lineId}</StepTitle>
      <p className="muted">
        {replaces
          ? `Line #${lineId} has a home from another phone. Link this phone's home instead.`
          : `Your family opened line #${lineId} for you. Link your home so a quake near it can open the line.`}{" "}
        Only a commitment goes on-chain; it does not say where home is.
      </p>
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button tone="primary" busy={busy} onClick={link}>
          <Link2 size={16} aria-hidden="true" />
          Link home with passkey
        </Button>
      </div>
    </Card>
  );
}
