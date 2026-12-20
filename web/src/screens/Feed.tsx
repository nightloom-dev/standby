// `/`: the live feed, map first. A rail on the left with the tally and the M4.5+ events (the ones
// confirmed on-chain pinned on top), the map on the right with the demo family's door and a strip of
// the same events over the days shown. The selected event, and the days shown, live in the URL.
import type { FeedQuake } from "@standby/api";
import { ArrowRight, Inbox, RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { MapLegend, QuakeMap } from "../map/index.tsx";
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
  Stat,
  useNow,
  useToast,
} from "../ui/index.ts";
import { FeedList, headline, markersOf, statusOf } from "./FeedList.tsx";
import { LoadError, useLoad } from "./load.tsx";
import "./feed.css";

/** Line ids count from 1 (line.md §1); the seeded demo family is expected to be the first line. */
export const DEMO_LINE_ID = 1;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const REFRESH_MS = 60_000;
const DAYS = [
  { value: "1", label: "24 hours" },
  { value: "3", label: "3 days" },
  { value: "7", label: "7 days" },
] as const;
type Days = (typeof DAYS)[number]["value"];

const DAY_OF_MONTH = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric" });
const DAY_AND_MONTH = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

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
      <h2 className="card__title">Demo family</h2>
      <p className="door__text">Three siblings on three continents keep one line for their mother.</p>
      <div className="door__actions">
        <Link className={buttonClass("primary")} href={href({ name: "line", lineId: DEMO_LINE_ID })}>
          Open line #{DEMO_LINE_ID}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
        <Link className={buttonClass("default")} href={href({ name: "mom" })}>
          Try it as mom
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

/** The marks under the strip: whole days for 3 and 7 days, every 6 hours for the last 24. */
function axisOf(days: number, now: number): string[] {
  const step = days === 1 ? 6 * HOUR_MS : DAY_MS;
  const count = (days * DAY_MS) / step;
  return Array.from({ length: count + 1 }, (_, index) => {
    if (index === count) return "now";
    const at = now - (count - index) * step;
    if (days === 1) return `${(count - index) * 6} h ago`;
    return index === 0 ? DAY_AND_MONTH.format(at) : DAY_OF_MONTH.format(at);
  });
}

/** One tick per event along the days shown, newest right; height is magnitude, amber is confirmed. */
function EventStrip({ quakes, days, span, now }: { quakes: FeedQuake[]; days: number; span: string; now: number }) {
  const windowMs = days * DAY_MS;
  const confirmed = quakes.filter((quake) => quake.onchain.confirmed).length;
  return (
    <div className="strip">
      <div className="strip__top">
        <MapLegend />
        <span className="label">
          {quakes.length} events over {span}, newest right
        </span>
      </div>
      <svg
        className="strip__ticks"
        viewBox="0 0 1000 56"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${quakes.length} events over the last ${span}, ${confirmed} confirmed on-chain.`}
      >
        <line className="strip__base" x1="0" y1="55.5" x2="1000" y2="55.5" />
        {quakes.map((quake) => {
          const { mag, timeMs } = quake.feeds.usgs;
          const x = Math.min(997, Math.max(3, (1 - (now - timeMs) / windowMs) * 1000));
          const status = statusOf(quake);
          const height = status === "confirmed" ? 52 : Math.min(50, 6 + (mag - 4.5) * 16);
          const width = status === "confirmed" ? 6 : 2;
          return (
            <rect
              key={quake.quakeId}
              className={`strip__tick strip__tick--${status}`}
              x={x - width / 2}
              y={56 - height}
              width={width}
              height={height}
            />
          );
        })}
      </svg>
      <div className="strip__axis" aria-hidden="true">
        {axisOf(days, now).map((mark) => (
          <span key={mark}>{mark}</span>
        ))}
      </div>
    </div>
  );
}

export function Feed() {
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
  const markers = useMemo(() => markersOf(quakes), [quakes]);
  const matched = quakes.filter((quake) => quake.feeds.emsc).length;
  const confirmed = quakes.filter((quake) => quake.onchain.confirmed).length;
  const span = DAYS.find((option) => option.value === days)?.label ?? "";
  const count = (value: number) => (feed.state === "ready" ? value : <Skeleton width="2.5rem" />);

  return (
    <div className="screen screen--bleed feed">
      <div className="feed__rail">
        <header className="feed__head">
          <h1 className="display">
            Real quakes, <em>confirmed on-chain.</em>
          </h1>
          <p className="lede">
            M4.5+ events from USGS and EMSC. When the two feeds agree, two watchers attest the event to a
            registry on Stellar testnet, and a family&rsquo;s line near it can open.
          </p>
        </header>

        <dl className="feed__tally" aria-label="The feed at a glance">
          <Stat label="Events M4.5+" value={count(quakes.length)} />
          <Stat label="Both feeds" value={count(matched)} />
          <Stat label="Confirmed" value={count(confirmed)} />
        </dl>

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

        <section className="feed__list" aria-label="Events">
          {feed.state === "loading" ? (
            <Busy label="Loading events">
              <ul className="quakes">
                {[0, 1, 2, 3, 4].map((row) => (
                  <li key={row} className="quake">
                    <Skeleton width="3.25rem" height="2.125rem" />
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

      <div className="feed__stage">
        <div className="feed__map">
          <QuakeMap quakes={markers} selectedId={selectedId} onSelect={select} legend={false} />
          {feed.state === "ready" ? <EventStrip quakes={quakes} days={Number(days)} span={span} now={now} /> : null}
        </div>
        <LineDoor />
      </div>
    </div>
  );
}
