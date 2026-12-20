// Mom's setup, after her wallet: her home on this phone, a line from the family, and the home
// linked to that line. Coordinates stay on the device; the link sends 32 zero bytes (ADR-0005).
import type { FeedQuake } from "@standby/api";
import { Crosshair, Link2, MapPin, Users } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { QuakeMap } from "../map/index.tsx";
import { type Home, usePorts, type Wallet } from "../ports.ts";
import { useRouter } from "../router/index.tsx";
import { Button, Card, Field, StepTitle, useToast } from "../ui/index.ts";
import { markersOf } from "./FeedList.tsx";
import { ActionError, useAction } from "./load.tsx";
import { CopyLink, SignedInAs } from "./session.tsx";

/** The radius drawn while mom picks a home before any line says its own. */
const DEFAULT_RADIUS_KM = 100;

/** Degrees as typed ("6.1164") in microdegrees, or null outside ±`limit` or with more than six decimals. */
function microdegrees(text: string, limit: number): number | null {
  if (!/^-?\d{1,3}(\.\d{1,6})?$/.test(text)) return null;
  const value = Math.round(Number(text) * 1e6);
  return Math.abs(value) <= limit * 1e6 ? value : null;
}

export function HomeStep({
  feed,
  radiusKm,
  initial,
  onSaved,
  onCancel,
}: {
  feed: FeedQuake[];
  radiusKm: number | null;
  initial?: Home | null;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const ports = usePorts();
  const { busy, error, run } = useAction();
  const [lat, setLat] = useState(initial ? (initial.latE6 / 1e6).toFixed(4) : "");
  const [lon, setLon] = useState(initial ? (initial.lonE6 / 1e6).toFixed(4) : "");
  const [tried, setTried] = useState(false);
  const latE6 = microdegrees(lat, 90);
  const lonE6 = microdegrees(lon, 180);
  const markers = useMemo(() => markersOf(feed), [feed]);
  const latestConfirmed = useMemo(
    () =>
      feed
        .filter((quake) => quake.onchain.confirmed)
        .sort((a, b) => b.feeds.usgs.timeMs - a.feeds.usgs.timeMs)[0] ?? null,
    [feed],
  );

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
          Tap the map where you live, or type its coordinates. They stay on this phone: nothing about them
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
          <div className="step__actions">
            <Button type="submit" tone="primary" busy={busy}>
              <MapPin size={16} aria-hidden="true" />
              Save home on this phone
            </Button>
            {latestConfirmed === null ? null : (
              <Button
                tone="ghost"
                onClick={() => {
                  setLat(latestConfirmed.feeds.usgs.lat.toFixed(4));
                  setLon(latestConfirmed.feeds.usgs.lon.toFixed(4));
                }}
              >
                <Crosshair size={16} aria-hidden="true" />
                Use latest confirmed quake
              </Button>
            )}
            {onCancel === undefined ? null : (
              <Button tone="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
          {latestConfirmed === null ? null : (
            <p className="faint">
              For a replay test: places home near M{latestConfirmed.feeds.usgs.mag.toFixed(1)} ·{" "}
              {latestConfirmed.feeds.usgs.place}.
            </p>
          )}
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

export function NoLine({ wallet, onSeeded }: { wallet: Wallet; onSeeded: () => void }) {
  const ports = usePorts();
  const toast = useToast();
  const { href } = useRouter();
  const { busy, error, run } = useAction();
  const link = new URL(href({ name: "newLine" }, { recipient: wallet.address }), window.location.origin).href;
  const seed = () =>
    run(async () => {
      const result = await ports.demoFamily(wallet.address);
      toast({
        tone: "ok",
        title: result.reused ? `Connected to line #${result.lineId}` : `Demo line #${result.lineId} ready`,
        body: "Three testnet siblings (EUR, CAD, GBP) joined your replay line.",
      });
      onSeeded();
    });
  return (
    <Card className="step">
      <span className="step__icon" aria-hidden="true">
        <Users size={22} />
      </span>
      <StepTitle>No family line yet</StepTitle>
      <p className="muted">
        Try the full flow on Stellar testnet with three demo siblings (EUR, CAD, GBP), or send the link below to your
        family so they can open a line for your wallet.
      </p>
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button tone="primary" busy={busy} onClick={seed}>
          <Users size={16} aria-hidden="true" />
          Connect 3 demo siblings
        </Button>
      </div>
      {busy ? (
        <p className="faint" role="status">
          Creating a 7-day replay line and joining three payers on Stellar testnet (about 20 s)…
        </p>
      ) : null}
      <div className="no-line__invite">
        <p className="faint">Or send this link to your family:</p>
        <CopyLink link={link} copied={{ tone: "ok", title: "Link copied", body: "Send it to your family." }} />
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
  /** The line already holds an older, non-zero home commitment. */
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
          ? `Line #${lineId} has an older home link. Link this phone's home instead.`
          : `Your family opened line #${lineId} for you. Link your home so a quake near it can open the line.`}{" "}
        Nothing about where home is goes on-chain: the home check runs on this device only.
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
