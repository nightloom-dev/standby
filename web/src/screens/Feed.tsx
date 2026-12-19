// `/`: the live feed. A map and a list of the same M4.5+ events, each marked by how far it got:
// one feed, both feeds, confirmed on-chain. The selected event, and the days shown, live in the URL.
import type { FeedQuake, Health } from "@standby/api";
import { ArrowRight, Inbox, RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type MapQuake, QuakeMap } from "../map/index.tsx";
import { usePorts } from "../ports.ts";
import { Link, useRouter } from "../router/index.tsx";
import {
  Busy,
  Button,
  buttonClass,
  Card,
  EmptyState,
  Field,
  formatClock,
  Segments,
  Skeleton,
  type Spike,
  Stat,
  SummaryBar,
  Trace,
  useNow,
  useToast,
} from "../ui/index.ts";
import { FeedList, statusOf } from "./FeedList.tsx";
import { type Loaded, LoadError, useLoad } from "./load.tsx";
import "./feed.css";

/** Line ids count from 1 (line.md §1); the seeded demo family is expected to be the first line. */
export const DEMO_LINE_ID = 1;

const DAY_MS = 86_400_000;
const REFRESH_MS = 60_000;
const DAYS = [
  { value: "1", label: "24 hours" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
] as const;
type Days = (typeof DAYS)[number]["value"];

const headline = (quake: FeedQuake): string => `M${quake.feeds.usgs.mag.toFixed(1)} · ${quake.feeds.usgs.place}`;

/** The pinned demo line, and a way into any other line by its id. */
function LineDoor() {
  const { href, navigate } = useRouter();
  const [text, setText] = useState("");
  const lineId = /^[1-9]\d{0,9}$/.test(text) && Number(text) <= 0xffff_ffff ? Number(text) : null;
  const error = text !== "" && lineId === null ? "A line id is a whole number, from 1 up." : null;

  const open = (event: FormEvent): void => {
    event.preventDefault();
    if (lineId !== null) navigate(href({ name: "line", lineId }));
  };

  return (
    <Card className="door">
      <div className="door__pinned">
        <p className="label">Pinned</p>
        <h2 className="card__title">Demo family</h2>
        <p className="muted">Three siblings on three continents keep one line for their mother.</p>
        <Link className={buttonClass("primary")} href={href({ name: "line", lineId: DEMO_LINE_ID })}>
          Open the demo line
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
      <form className="door__form" onSubmit={open} noValidate>
        <Field
          label="Or open a line by its id"
          prefix="#"
          inputMode="numeric"
          autoComplete="off"
          placeholder="e.g. 2"
          value={text}
          onChange={(event) => setText(event.target.value.trim())}
          error={error}
          hint="Every line is public on Stellar testnet."
        />
        <Button type="submit" disabled={lineId === null}>
          Open
        </Button>
      </form>
    </Card>
  );
}

export function Feed({ health }: { health: Loaded<Health> }) {
  const ports = usePorts();
  const { query, setQuery } = useRouter();
  const toast = useToast();
  const now = useNow();

  const days: Days = DAYS.find((option) => option.value === query.get("days"))?.value ?? "7";
  const [feed, reload] = useLoad(() => ports.feed(Number(days)), `feed-${days}`);

  // Newest first, whatever order the server used.
  const quakes = useMemo(
    () => (feed.state === "ready" ? [...feed.data].sort((a, b) => b.feeds.usgs.timeMs - a.feeds.usgs.timeMs) : []),
    [feed],
  );
  const selectedId = quakes.some((quake) => quake.quakeId === query.get("quake")) ? query.get("quake") : null;

  useEffect(() => {
    const timer = window.setInterval(reload, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [reload]);

  // A toast when an event we were already showing becomes confirmed.
  const confirmedBefore = useRef(new Map<string, boolean>());
  useEffect(() => {
    for (const quake of quakes) {
      if (quake.onchain.confirmed && confirmedBefore.current.get(quake.quakeId) === false) {
        toast({ tone: "accent", title: "Confirmed on-chain", body: headline(quake) });
      }
      confirmedBefore.current.set(quake.quakeId, quake.onchain.confirmed);
    }
  }, [quakes, toast]);

  // A marker picked on the map may be far down the list.
  useEffect(() => {
    if (selectedId === null) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(`quake-${selectedId}`)
      ?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [selectedId]);

  const select = (id: string | null): void => setQuery({ quake: id });

  // Memoized: the map redraws its source whenever this array changes.
  const markers = useMemo<MapQuake[]>(
    () =>
      quakes.map((quake) => ({
        id: quake.quakeId,
        lat: quake.feeds.usgs.lat,
        lon: quake.feeds.usgs.lon,
        mag: quake.feeds.usgs.mag,
        status: statusOf(quake),
      })),
    [quakes],
  );
  const windowMs = Number(days) * DAY_MS;
  const spikes: Spike[] = quakes.map((quake) => ({
    id: quake.quakeId,
    at: 1 - (now - quake.feeds.usgs.timeMs) / windowMs,
    size: (quake.feeds.usgs.mag - 4) / 4,
    strong: quake.onchain.confirmed,
  }));
  const matched = quakes.filter((quake) => quake.feeds.emsc).length;
  const confirmed = quakes.filter((quake) => quake.onchain.confirmed).length;
  const span = DAYS.find((option) => option.value === days)?.label ?? "";
  const count = (value: number) => (feed.state === "ready" ? value : <Skeleton width="2.5rem" />);

  return (
    <div className="screen">
      <header className="feed__head">
        <div className="screen__title">
          <h1 className="display">
            Real quakes, <em>confirmed on-chain.</em>
          </h1>
          <p className="lede">
            M4.5+ events from USGS and EMSC. When the two feeds agree, two watchers attest the event to a
            registry on Stellar testnet, and a family&rsquo;s line near it can open.
          </p>
        </div>
        <LineDoor />
      </header>

      <SummaryBar
        label="The feed at a glance"
        trace={
          <Trace
            spikes={spikes}
            live={confirmed > 0}
            label={`Seismograph of the last ${span}: ${quakes.length} events, ${confirmed} confirmed on-chain.`}
          />
        }
      >
        <Stat label="Events M4.5+" value={count(quakes.length)} note={`in the last ${span}`} />
        <Stat label="Both feeds" value={count(matched)} note="USGS and EMSC agree" />
        <Stat label="Confirmed" value={count(confirmed)} note="in the on-chain registry" />
        <Stat
          label="Latest ledger"
          value={
            health.state === "ready" ? (
              health.data.latestLedger.toLocaleString("en")
            ) : health.state === "loading" ? (
              <Skeleton width="5rem" />
            ) : (
              "—"
            )
          }
          note={health.state === "error" ? "The testnet RPC is out of reach" : "Stellar testnet"}
        />
      </SummaryBar>

      <div className="feed__bar">
        <Segments items={[...DAYS]} value={days} onChange={(value) => setQuery({ days: value })} label="Period" />
        <div className="feed__fresh">
          {feed.state === "ready" ? <span className="faint">Updated {formatClock(feed.at, true)}</span> : null}
          <Button small tone="ghost" onClick={reload} busy={feed.state === "ready" && feed.refreshing}>
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="feed__body">
        <div className="feed__map">
          <QuakeMap quakes={markers} selectedId={selectedId} onSelect={select} />
        </div>
        <section className="feed__list" aria-label="Events">
          {feed.state === "loading" ? (
            <Busy label="Loading events">
              <ul className="quakes">
                {[0, 1, 2, 3, 4].map((row) => (
                  <li key={row} className="quake">
                    <Skeleton width="3.5rem" height="2.5rem" />
                    <Skeleton width="70%" height="1.25rem" />
                  </li>
                ))}
              </ul>
            </Busy>
          ) : feed.state === "error" ? (
            <LoadError error={feed.error} onRetry={reload} />
          ) : quakes.length === 0 ? (
            <EmptyState
              icon={<Inbox size={20} />}
              title={`No M4.5+ events in the last ${span}`}
              action={days === "7" ? undefined : <Button onClick={() => setQuery({ days: "7" })}>Show 7 days</Button>}
            >
              A quiet stretch. The feeds are checked every few minutes, and this list fills by itself.
            </EmptyState>
          ) : (
            <FeedList quakes={quakes} selectedId={selectedId} onSelect={select} now={now} />
          )}
        </section>
      </div>
    </div>
  );
}
