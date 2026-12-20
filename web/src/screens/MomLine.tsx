// Mom's line once it is set up: on standby, a confirmed quake near home that can open it,
// or open with what the family can pay. The unlock is the seismograph's moment.
import type { RateResponse } from "@standby/api";
import { Activity, LockOpen, MapPin, Moon, QrCode } from "lucide-react";
import { useState } from "react";
import { fiatOf, formatCap, formatUnits, formatUsdc } from "../amounts/index.ts";
import { type Home, usePorts } from "../ports.ts";
import { isReplay, ReplayLabel, shortId } from "../receipts/index.tsx";
import {
  Button,
  Card,
  formatMoment,
  formatRelative,
  formatSpan,
  type StepState,
  Steps,
  StepTitle,
  Trace,
  useToast,
} from "../ui/index.ts";
import { FeedChips } from "./FeedList.tsx";
import type { LineData } from "./line-data.ts";
import { ActionError, useAction } from "./load.tsx";
import type { Candidate } from "./mom-data.ts";

/** "₱16,451.07": USDC stroops in the corridor's money at Gaian's rate. */
export function inFiat(stroops: bigint | string, rate: RateResponse): string {
  return formatCap({ currency: rate.fiatCurrency, amount: fiatOf(stroops, rate.exchangeRate).toString() });
}

/** "Ana · Madrid, Luis · Toronto and Marta · London". */
function payerNames(data: LineData): string {
  const names = data.payers.map(({ payer }) => data.names[payer] ?? shortId(payer, 4, 4));
  return new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names);
}

const UNLOCK_STEPS = ["Checking the line and the quake", "Preparing the request on this phone", "Opening the line"];

export function UnlockCard({
  data,
  home,
  candidate,
  onOpened,
}: {
  data: LineData;
  home: Home;
  candidate: Candidate;
  onOpened: () => void;
}) {
  const ports = usePorts();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [phase, setPhase] = useState(-1);
  const { line } = data;
  const { quake, feed } = candidate;
  const open = () =>
    run(async () => {
      setPhase(0);
      const inputs = await ports.zoneInputs(line.lineId, quake.quakeId);
      setPhase(1);
      const proof = await ports.zone.prove(home, inputs);
      setPhase(2);
      await ports.wallet.signAndSubmit({ fn: "unlock", lineId: line.lineId, quakeId: quake.quakeId, proof });
      setPhase(3);
      toast({ tone: "accent", title: "Line open", body: `${feed.feeds.usgs.place}: the family's line is open.` });
      onOpened();
    });
  const stateOf = (index: number): StepState =>
    index < phase ? "done" : index > phase ? "todo" : error !== null ? "failed" : busy ? "busy" : "done";

  return (
    <Card className="step step--alert">
      <span className="step__icon" aria-hidden="true">
        <Activity size={22} />
      </span>
      <StepTitle>A quake near home was confirmed</StepTitle>
      <div className="mom-quake">
        <p className="mom-quake__head">
          <span className="mom-quake__mag num">M{formatUnits(quake.magX10, 1, { min: 1, max: 1 })}</span>
          <span>{feed.feeds.usgs.place}</span>
        </p>
        <p className="faint">
          {formatRelative(quake.timeMs, Date.now())} · {formatMoment(quake.timeMs)}
        </p>
        <FeedChips quake={feed} />
        {isReplay(quake, line) ? <ReplayLabel quake={quake} /> : null}
      </div>
      <p className="muted">
        The quake watchers confirmed this quake. The check that home is within {line.rule.radiusKm} km of it runs on this
        phone only. The line opens for {formatSpan(line.rule.openSecs * 1000)}.
      </p>
      {phase < 0 ? null : (
        <Steps label="Opening the line" items={UNLOCK_STEPS.map((label, index) => ({ label, state: stateOf(index) }))} />
      )}
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button tone="primary" busy={busy} onClick={open}>
          <LockOpen size={16} aria-hidden="true" />
          {error === null ? "Open my line" : "Try again"}
        </Button>
      </div>
    </Card>
  );
}

export function OpenCard({
  data,
  can,
  rate,
  now,
  onPay,
}: {
  data: LineData;
  can: bigint;
  rate: RateResponse;
  now: number;
  onPay: () => void;
}) {
  const openUntilMs = data.line.openUntil * 1000;
  const latest = data.unlocks[0];
  return (
    <Card className="step step--open">
      <Trace
        tall
        live
        spikes={[{ id: "open", at: 0.68, size: 0.95, strong: true }]}
        label={`The line opened ${latest ? formatRelative(latest.unlock.timeMs, now) : ""} and is open now.`}
      />
      <StepTitle>Ready to pay</StepTitle>
      <p className="mom-open__figure num">{inFiat(can, rate)}</p>
      <p className="muted">
        from {payerNames(data)} · {formatUsdc(can)} USDC · open for {formatSpan(openUntilMs - now)} more, until{" "}
        {formatMoment(openUntilMs)}
      </p>
      {latest?.quake && isReplay(latest.quake, data.line) ? <ReplayLabel quake={latest.quake} /> : null}
      <div className="step__actions">
        <Button tone="primary" onClick={onPay} disabled={can === 0n}>
          <QrCode size={16} aria-hidden="true" />
          Pay a merchant
        </Button>
      </div>
    </Card>
  );
}

export function StandbyCard({ data, onChangeHome }: { data: LineData; onChangeHome?: () => void }) {
  const { rule } = data.line;
  const latest = data.unlocks[0];
  return (
    <Card className="step">
      <Trace label="The line is on standby: the trace is flat." />
      <span className="step__icon" aria-hidden="true">
        <Moon size={22} />
      </span>
      <StepTitle>On standby</StepTitle>
      <p className="muted">
        Nothing leaves your family&rsquo;s wallets until a quake of M{formatUnits(rule.minMagX10, 1, { min: 1, max: 1 })} or
        stronger happens within {rule.radiusKm} km of home. The line opens for {formatSpan(rule.openSecs * 1000)} when the
        quake watchers confirm the quake; the home check runs on this phone only.
      </p>
      {latest ? (
        <p className="faint">
          Last opened {formatMoment(latest.unlock.timeMs)}
          {latest.quake && isReplay(latest.quake, data.line) ? " on a replayed event" : ""}.
        </p>
      ) : null}
      {onChangeHome === undefined ? null : (
        <div className="step__actions">
          <Button small tone="ghost" onClick={onChangeHome}>
            <MapPin size={14} aria-hidden="true" />
            Change home on this phone
          </Button>
        </div>
      )}
    </Card>
  );
}
