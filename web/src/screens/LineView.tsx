// `/line/:id`: what a sibling sees. On the left, the map of what the chain knows about home; on the
// right, the console: the summary, the rule, the payers, the fairness ledger and the on-chain activity.
import type { Health } from "@standby/api";
import { LockOpen, Moon, Unplug, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { formatPercent, formatUnits, formatUsdc, fraction } from "../amounts/index.ts";
import { type MapQuake, QuakeMap } from "../map/index.tsx";
import { usePorts } from "../ports.ts";
import { AddressLink, shortId } from "../receipts/index.tsx";
import { Link, useRouter } from "../router/index.tsx";
import { Busy, buttonClass, EmptyState, formatDate, formatMoment, formatSpan, Skeleton, useNow } from "../ui/index.ts";
import { Activity, type ActivityTab, degrees } from "./LineActivity.tsx";
import { Ledger, Payers } from "./LinePayers.tsx";
import { type LineData, loadLine, spendable } from "./line-data.ts";
import { type Loaded, LoadError, useLoad } from "./load.tsx";
import "./line.css";

function Frame({ lineId, tail, lede, children }: { lineId: number; tail: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <div className="screen">
      <header className="screen__title">
        <h1 className="display">
          Line #{lineId}, <em>{tail}</em>
        </h1>
        {lede === undefined ? null : <p className="lede">{lede}</p>}
      </header>
      {children}
    </div>
  );
}

function Rule({ data }: { data: LineData }) {
  const { rule, home, createdMs } = data.line;
  const items: [string, ReactNode][] = [
    ["Opens on", `M${formatUnits(rule.minMagX10, 1, { min: 1, max: 1 })} or stronger`],
    ["Where", `within ${rule.radiusKm} km of home`],
    ["Stays open", `${formatSpan(rule.openSecs * 1000)} per event`],
    ["Counts events", `since ${formatDate(rule.sinceMs)}, up to ${formatSpan(rule.maxAgeSecs * 1000)} old`],
    [
      "Home",
      home === null ? (
        "not set yet"
      ) : (
        <>
          private, committed as <span className="mono">{shortId(home)}</span>
        </>
      ),
    ],
    ["Created", formatMoment(createdMs)],
  ];
  return (
    <dl className="rule" aria-label="The rule of this line">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="label">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The chain never learns where home is: only that it lies within the rule's radius of the quake
 * that opened the line. So the map draws that circle around the epicentre, never a home pin.
 */
function HomeMap({ data }: { data: LineData }) {
  const { line, unlocks } = data;
  const quakes: MapQuake[] = unlocks.flatMap(({ quake }) =>
    quake === null
      ? []
      : [{ id: quake.quakeId, lat: quake.latE6 / 1e6, lon: quake.lonE6 / 1e6, mag: quake.magX10 / 10, status: "confirmed" }],
  );
  const latest = unlocks.find(({ quake }) => quake !== null)?.quake ?? null;
  const radiusKm = line.rule.radiusKm;
  return (
    <aside className="line__map" aria-labelledby="knows-title">
      <QuakeMap
        quakes={quakes}
        selectedId={null}
        onSelect={() => undefined}
        zone={latest === null ? null : { lat: latest.latE6 / 1e6, lon: latest.lonE6 / 1e6, radiusKm }}
        legend={false}
      />
      <div className="card line__knows">
        <h2 className="card__title" id="knows-title">
          What the chain knows about home
        </h2>
        <p className="muted">
          {latest === null
            ? `Only a commitment. When a confirmed quake opens the line, mom’s phone proves home lies within ${radiusKm} km of its epicentre, and that circle shows here.`
            : `Only that it lies inside this ${radiusKm} km circle: mom’s phone proved it when the line opened. Home is somewhere in here.`}{" "}
          The address never leaves her phone.
        </p>
        <dl>
          <div>
            <dt className="label">Home, committed</dt>
            <dd className="mono">{line.home === null ? "not set yet" : shortId(line.home)}</dd>
          </div>
          {latest === null ? null : (
            <>
              <div>
                <dt className="label">Epicentre</dt>
                <dd className="mono">
                  {degrees(latest.latE6, "N", "S")} {degrees(latest.lonE6, "E", "W")}
                </dd>
              </div>
              <div>
                <dt className="label">Depth</dt>
                <dd className="mono">{formatUnits(latest.depthM, 3, { min: 0, max: 0 })} km</dd>
              </div>
            </>
          )}
        </dl>
      </div>
    </aside>
  );
}

const TABS: readonly ActivityTab[] = ["all", "spends", "unlocks"];

function Body({ lineId, data }: { lineId: number; data: LineData }) {
  const now = useNow();
  const { query, setQuery, href } = useRouter();
  const { line, names } = data;

  const openUntilMs = line.openUntil * 1000;
  const open = openUntilMs > now;
  const tab = TABS.find((name) => name === query.get("tab")) ?? "all";

  return (
    <div className="screen--bleed line">
      <div className="line__console">
        <header className="line__head">
          <div className="line__intro">
            {/* The words read "Line #9, open for 45 h." to a screen reader and to the tests. */}
            <h1 className="line__title">
              Line #{lineId}
              <span className="sr-only">, </span>
              <span className={open ? "line__badge line__badge--open" : "line__badge"}>
                {open ? <LockOpen size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
                <span>
                  {open ? `open for ${formatSpan(openUntilMs - now)}` : "on standby"}
                  <span className="sr-only">.</span>
                </span>
              </span>
            </h1>
            <p className="line__lede">
              A standing credit line for <AddressLink address={line.recipient} names={names} />. Nothing leaves the
              payers&rsquo; wallets until a confirmed quake near home opens it.
            </p>
          </div>
          <Link className={buttonClass("default", true)} href={href({ name: "join", lineId })}>
            <UserPlus size={14} aria-hidden="true" />
            Join this line
          </Link>
        </header>

        <dl className="line__sum" aria-label="The line at a glance">
          <div>
            <dt className="label">Limit</dt>
            <dd>
              <span className="line__figure num">
                {formatUsdc(line.limit)}
                <small>USDC</small>
              </span>
              <span className="line__note">for the whole life of the line</span>
            </dd>
          </div>
          <div>
            <dt className="label">Used</dt>
            <dd>
              <span className="line__figure num">
                {formatUsdc(line.used)}
                <small>USDC</small>
              </span>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${fraction(line.used, line.limit) * 100}%` }} />
              </span>
              <span className="line__note">{formatPercent(line.used, line.limit)}% of the limit</span>
            </dd>
          </div>
          <div>
            <dt className="label">Available</dt>
            <dd>
              <span className="line__figure num">
                {formatUsdc(spendable(data))}
                <small>USDC</small>
              </span>
              <span className="line__note">{open ? "the payers can cover now" : "locked until an event"}</span>
            </dd>
          </div>
          <div className={open ? "line__sum-open" : undefined}>
            <dt className="label">State</dt>
            <dd>
              <span className="line__figure">{open ? "Open" : "Standby"}</span>
              <span className="line__note">
                {open ? `until ${formatMoment(openUntilMs)}` : "opens on a confirmed quake near home"}
              </span>
            </dd>
          </div>
        </dl>

        <Rule data={data} />
        <Payers data={data} now={now} />
        <Ledger data={data} />
        <Activity data={data} now={now} tab={tab} onTab={(value) => setQuery({ tab: value === "all" ? null : value })} />
      </div>
      <HomeMap data={data} />
    </div>
  );
}

function Loading({ lineId }: { lineId: number }) {
  return (
    <Frame lineId={lineId} tail="reading the chain…">
      <Busy label="Loading the line" className="line__wait">
        <Skeleton height="11rem" />
        <Skeleton height="4.5rem" />
        <Skeleton height="16rem" />
      </Busy>
    </Frame>
  );
}

function OnChain({ lineId }: { lineId: number }) {
  const ports = usePorts();
  const [loaded, reload] = useLoad(() => loadLine(ports, lineId), `line-${lineId}`);
  if (loaded.state === "loading") return <Loading lineId={lineId} />;
  if (loaded.state === "error") {
    return (
      <Frame lineId={lineId} tail="out of reach.">
        <LoadError error={loaded.error} onRetry={reload} />
      </Frame>
    );
  }
  return <Body lineId={lineId} data={loaded.data} />;
}

export function LineView({
  lineId,
  health,
  onRetryHealth,
}: {
  lineId: number;
  health: Loaded<Health>;
  onRetryHealth: () => void;
}) {
  const { href } = useRouter();
  if (health.state === "loading") return <Loading lineId={lineId} />;
  if (health.state === "error") {
    return (
      <Frame lineId={lineId} tail="out of reach.">
        <LoadError error={health.error} onRetry={onRetryHealth} />
      </Frame>
    );
  }
  // INV-7: no contract address, no numbers. The server reports the ids of deployments/testnet.json.
  if (health.data.line === null) {
    return (
      <Frame lineId={lineId} tail="not on testnet yet.">
        <EmptyState
          icon={<Unplug size={20} />}
          title="Contracts are not deployed on testnet yet"
          action={
            <Link className={buttonClass()} href={href({ name: "feed" })}>
              Back to the live feed
            </Link>
          }
        >
          The line contract has no testnet address yet, so there is no limit, payer or spend to read. This
          screen stays empty until every number on it comes from the chain.
        </EmptyState>
      </Frame>
    );
  }
  return <OnChain lineId={lineId} />;
}
