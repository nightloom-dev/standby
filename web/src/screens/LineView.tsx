// `/line/:id`: what a sibling sees. The summary bar on top (limit, used, standby or open until),
// the rule, then payers with the fairness ledger, spends with receipts, and the unlock history.
import type { Health } from "@standby/api";
import { LockOpen, Moon, Unplug, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { formatPercent, formatUnits, formatUsdc, fraction } from "../amounts/index.ts";
import { usePorts } from "../ports.ts";
import { AddressLink, shortId } from "../receipts/index.tsx";
import { Link, useRouter } from "../router/index.tsx";
import {
  buttonClass,
  Card,
  EmptyState,
  formatDate,
  formatMoment,
  formatSpan,
  Skeleton,
  type Spike,
  Stat,
  SummaryBar,
  TabPanel,
  Tabs,
  Trace,
  useNow,
} from "../ui/index.ts";
import { SpendsPanel, UnlocksPanel } from "./LineActivity.tsx";
import { PayersPanel } from "./LinePayers.tsx";
import { type LineData, loadLine, spendable } from "./line-data.ts";
import { type Loaded, LoadError, useLoad } from "./load.tsx";
import "./line.css";

type Tab = "payers" | "spends" | "unlocks";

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
    <Card tight>
      <dl className="rule" aria-label="The rule of this line">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt className="label">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Body({ lineId, data }: { lineId: number; data: LineData }) {
  const now = useNow();
  const { query, setQuery, href } = useRouter();
  const { line, payers, spends, unlocks, names } = data;

  const openUntilMs = line.openUntil * 1000;
  const open = openUntilMs > now;
  const tab: Tab = (["payers", "spends", "unlocks"] as const).find((name) => name === query.get("tab")) ?? "payers";

  // The trace runs from the line's creation to now; each unlock is a burst on it.
  const life = Math.max(1, now - line.createdMs);
  const spikes: Spike[] = unlocks.map(({ unlock }) => {
    const stillOpen = unlock.openUntil * 1000 > now;
    return {
      id: unlock.txHash,
      at: (unlock.timeMs - line.createdMs) / life,
      // The burst that holds the line open stands tall; earlier ones are history.
      size: stillOpen ? 1 : 0.4,
      strong: stillOpen,
    };
  });

  return (
    <Frame
      lineId={lineId}
      tail={open ? `open for ${formatSpan(openUntilMs - now)}.` : "on standby."}
      lede={
        <>
          A standing credit line for <AddressLink address={line.recipient} names={names} />. Nothing leaves the
          payers&rsquo; wallets until a confirmed quake near home opens it.
        </>
      }
    >
      <SummaryBar
        label="The line at a glance"
        trace={
          <Trace
            spikes={spikes}
            live={open}
            label={
              open
                ? `The line is open until ${formatMoment(openUntilMs)}.`
                : `The line is on standby. It has been unlocked ${unlocks.length} times.`
            }
          />
        }
      >
        <Stat label="Limit" value={formatUsdc(line.limit)} unit="USDC" note="for the whole life of the line" />
        <Stat
          label="Used"
          value={formatUsdc(line.used)}
          unit="USDC"
          note={
            <>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${fraction(line.used, line.limit) * 100}%` }} />
              </span>
              {formatPercent(line.used, line.limit)}% of the limit
            </>
          }
        />
        <Stat
          label="Available"
          value={formatUsdc(spendable(data))}
          unit="USDC"
          note={open ? "the payers can cover now" : "locked until an event"}
        />
        <Stat
          label="State"
          value={
            open ? (
              <span className="line__state line__state--open">
                <LockOpen size={20} aria-hidden="true" />
                Open
              </span>
            ) : (
              <span className="line__state">
                <Moon size={20} aria-hidden="true" />
                Standby
              </span>
            )
          }
          note={open ? `until ${formatMoment(openUntilMs)}` : "opens on a confirmed quake near home"}
        />
      </SummaryBar>

      <Rule data={data} />

      <div className="line__tabs">
        <Tabs<Tab>
          name="line"
          label="Sections of the line"
          value={tab}
          onChange={(value) => setQuery({ tab: value === "payers" ? null : value })}
          items={[
            { value: "payers", label: "Payers", count: payers.length },
            { value: "spends", label: "Spends", count: spends.length },
            { value: "unlocks", label: "Unlocks", count: unlocks.length },
          ]}
        />
        <Link className={buttonClass("default", true)} href={href({ name: "join", lineId })}>
          <UserPlus size={14} aria-hidden="true" />
          Join this line
        </Link>
      </div>

      <TabPanel name="line" value={tab}>
        {tab === "payers" ? <PayersPanel data={data} now={now} /> : null}
        {tab === "spends" ? <SpendsPanel data={data} now={now} /> : null}
        {tab === "unlocks" ? <UnlocksPanel data={data} now={now} /> : null}
      </TabPanel>
    </Frame>
  );
}

function Loading({ lineId }: { lineId: number }) {
  return (
    <Frame lineId={lineId} tail="reading the chain…">
      <div role="status" aria-busy="true" aria-label="Loading the line" className="line__wait">
        <Skeleton height="11rem" />
        <Skeleton height="4.5rem" />
        <Skeleton height="16rem" />
      </div>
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
