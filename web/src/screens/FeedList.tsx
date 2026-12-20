// The event list of the feed. A row says what the SPEC's card says: "M4.9 · 14 km W of
// Sarangani · USGS ✓ EMSC ✓ on-chain ✓". Opened, it shows both readings as the feeds sent them.
// Events confirmed on-chain are pinned in their own group on top and open until another is picked.
import type { FeedQuake, FeedReading } from "@standby/api";
import { ArrowUpRight, Check, ChevronDown, Clock, Minus } from "lucide-react";
import { type MapQuake, type QuakeStatus, STATUS_LABEL } from "../map/index.tsx";
import { TxLink } from "../receipts/index.tsx";
import { Chip, formatClock, formatMoment, formatRelative } from "../ui/index.ts";

export const headline = (quake: FeedQuake): string => `M${quake.feeds.usgs.mag.toFixed(1)} · ${quake.feeds.usgs.place}`;

/** The feed as map markers, placed by the USGS reading; a confirmed event is named beside its marker. */
export function markersOf(feed: FeedQuake[]): MapQuake[] {
  return feed.map((quake) => ({
    id: quake.quakeId,
    lat: quake.feeds.usgs.lat,
    lon: quake.feeds.usgs.lon,
    mag: quake.feeds.usgs.mag,
    status: statusOf(quake),
    ...(quake.onchain.confirmed
      ? { tag: { title: headline(quake), note: `confirmed on-chain · ${formatMoment(quake.feeds.usgs.timeMs)}` } }
      : {}),
  }));
}

export function statusOf(quake: FeedQuake): QuakeStatus {
  if (quake.onchain.confirmed) return "confirmed";
  return quake.feeds.emsc ? "both" : "usgs";
}

const coordinate = (value: number, positive: string, negative: string): string =>
  `${Math.abs(value)}°${value < 0 ? negative : positive}`;

/** The rows of the readings table: one function per row, so a missing EMSC reading stays one dash. */
const ROWS: { label: string; cell: (reading: FeedReading) => string }[] = [
  { label: "Magnitude", cell: (reading) => reading.mag.toFixed(1) },
  { label: "Origin time", cell: (reading) => formatClock(reading.timeMs, true) },
  {
    label: "Epicentre",
    cell: (reading) => `${coordinate(reading.lat, "N", "S")} ${coordinate(reading.lon, "E", "W")}`,
  },
  { label: "Depth", cell: (reading) => `${reading.depthKm} km` },
  { label: "Place", cell: (reading) => reading.place },
  { label: "Located by", cell: (reading) => reading.author },
];

export function FeedChips({ quake }: { quake: FeedQuake }) {
  const check = <Check size={12} aria-hidden="true" />;
  const dash = <Minus size={12} aria-hidden="true" />;
  return (
    <ul className="quake__chips" aria-label="Sources">
      <li>
        <Chip tone="ok" icon={check}>
          USGS
        </Chip>
      </li>
      <li>
        {quake.feeds.emsc ? (
          <Chip tone="ok" icon={check}>
            EMSC
          </Chip>
        ) : (
          <Chip tone="off" icon={dash}>
            EMSC<span className="sr-only">: no matching reading</span>
          </Chip>
        )}
      </li>
      <li>
        {quake.onchain.confirmed ? (
          <Chip tone="accent" icon={check}>
            On-chain
          </Chip>
        ) : quake.feeds.emsc ? (
          <Chip tone="pend" icon={<Clock size={12} aria-hidden="true" />}>
            On-chain pending
          </Chip>
        ) : (
          <Chip tone="off" icon={dash}>
            On-chain<span className="sr-only">: needs both feeds</span>
          </Chip>
        )}
      </li>
    </ul>
  );
}

function Readings({ quake }: { quake: FeedQuake }) {
  const { usgs, emsc } = quake.feeds;
  return (
    <div className="quake__details" id={`quake-${quake.quakeId}-details`}>
      <table className="readings">
        <thead>
          <tr>
            <td />
            <th scope="col">USGS</th>
            <th scope="col">EMSC</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.cell(usgs)}</td>
              <td>{emsc ? row.cell(emsc) : "—"}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Event page</th>
            {([["usgs", usgs], ["emsc", emsc]] as const).map(([feed, reading]) => (
              <td key={feed}>
                {reading ? (
                  <a className="ext mono" href={reading.url} target="_blank" rel="noreferrer">
                    {reading.sourceId}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                ) : (
                  "—"
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="quake__registry">
        {quake.onchain.confirmed ? (
          quake.onchain.txHash ? (
            <>
              The registry confirmed it in <TxLink hash={quake.onchain.txHash} label="Registry transaction" />
            </>
          ) : (
            "The registry has it confirmed; the testnet RPC no longer serves that transaction."
          )
        ) : emsc ? (
          "Both feeds agree. The watchers have not attested it to the registry yet."
        ) : (
          "Only USGS has this event, so the registry cannot confirm it."
        )}
      </p>
    </div>
  );
}

type ListProps = {
  quakes: FeedQuake[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  now: number;
};

export function FeedList({ quakes, ...props }: ListProps) {
  const confirmed = quakes.filter((quake) => quake.onchain.confirmed);
  const rest = quakes.filter((quake) => !quake.onchain.confirmed);
  return (
    <>
      {confirmed.length > 0 ? (
        <>
          <h2 className="quakes__group label">confirmed on-chain · {confirmed.length}</h2>
          <Rows quakes={confirmed} {...props} />
        </>
      ) : null}
      {rest.length > 0 ? (
        <>
          <h2 className="quakes__group label">
            {confirmed.length > 0 ? "all other events" : "all events"}, newest first · {rest.length}
          </h2>
          <Rows quakes={rest} {...props} />
        </>
      ) : null}
    </>
  );
}

function Rows({ quakes, selectedId, onSelect, now }: ListProps) {
  return (
    <ol className="quakes">
      {quakes.map((quake) => {
        const { usgs } = quake.feeds;
        const status = statusOf(quake);
        const selected = quake.quakeId === selectedId;
        const open = selected || (selectedId === null && status === "confirmed");
        return (
          <li
            key={quake.quakeId}
            id={`quake-${quake.quakeId}`}
            className={`quake quake--${status}${selected ? " quake--selected" : ""}`}
          >
            <button
              type="button"
              className="quake__head"
              aria-expanded={open}
              aria-controls={`quake-${quake.quakeId}-details`}
              onClick={() => onSelect(selected ? null : quake.quakeId)}
            >
              <span className={`quake__mag quake__mag--${status}`} title={STATUS_LABEL[status]}>
                M{usgs.mag.toFixed(1)}
              </span>
              <span className="quake__main">
                <span className="quake__place">{usgs.place}</span>
                <span className="quake__when">
                  {formatRelative(usgs.timeMs, now)} · {formatMoment(usgs.timeMs)}
                </span>
              </span>
              <ChevronDown className="quake__chevron" size={18} aria-hidden="true" />
            </button>
            <FeedChips quake={quake} />
            {open ? <Readings quake={quake} /> : null}
          </li>
        );
      })}
    </ol>
  );
}
