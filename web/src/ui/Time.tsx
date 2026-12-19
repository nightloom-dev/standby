// How a moment is written on screen. Absolute times are always UTC and say so: the feeds,
// the ledger and the people looking at one line sit in different time zones.
import { useEffect, useState } from "react";

const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false });
const CLOCK_SECONDS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** "19 Dec 2026". */
export function formatDate(ms: number): string {
  return DATE.format(ms);
}

/** "08:14 UTC", or "08:14:22 UTC" with seconds. */
export function formatClock(ms: number, seconds = false): string {
  return `${(seconds ? CLOCK_SECONDS : CLOCK).format(ms)} UTC`;
}

/** "19 Dec 2026, 08:14 UTC". */
export function formatMoment(ms: number, seconds = false): string {
  return `${formatDate(ms)}, ${formatClock(ms, seconds)}`;
}

/** A length of time in one unit: "45 s", "12 min", "46 h", and days from three days up: "5 d". */
export function formatSpan(ms: number): string {
  const seconds = Math.floor(Math.abs(ms) / 1000);
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 259_200) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86_400)} d`;
}

/** "2 h ago", "in 46 h", or "just now" within a minute either way. */
export function formatRelative(ms: number, now: number): string {
  const distance = ms - now;
  if (Math.abs(distance) < 60_000) return "just now";
  return distance < 0 ? `${formatSpan(distance)} ago` : `in ${formatSpan(distance)}`;
}

/** The current time, refreshed every `stepMs`, so relative times and open windows stay true. */
export function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), stepMs);
    return () => window.clearInterval(timer);
  }, [stepMs]);
  return now;
}

/** A moment as a `<time>`: relative when `now` is given, absolute otherwise; the full UTC time is the tooltip. */
export function Time({ ms, now, className }: { ms: number; now?: number; className?: string }) {
  return (
    <time className={className} dateTime={new Date(ms).toISOString()} title={formatMoment(ms, true)}>
      {now === undefined ? formatMoment(ms) : formatRelative(ms, now)}
    </time>
  );
}
