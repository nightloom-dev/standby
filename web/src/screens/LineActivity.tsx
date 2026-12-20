// What happened on a line: spends with their receipts, and the unlock history with the REPLAY
// label of AC-07.
import { Activity, LockOpen, Receipt, WalletCards } from "lucide-react";
import { useState } from "react";
import { formatUnits, formatUsdc } from "../amounts/index.ts";
import type { Quake } from "../ports.ts";
import { isReplay, ReplayLabel, shortId, SpendReceipt, spendState, SpendStatusChip, TxLink } from "../receipts/index.tsx";
import { Button, Chip, Dialog, EmptyState, formatMoment, Time } from "../ui/index.ts";
import type { LineData } from "./line-data.ts";

function TxSlot({ name, hash }: { name: string; hash: string | null | undefined }) {
  return (
    <span className="row__tx">
      <span className="faint">{name}</span>{" "}
      {hash ? <TxLink hash={hash} label={`${name} transaction`} /> : <span className="faint">—</span>}
    </span>
  );
}

export function SpendsPanel({ data, now }: { data: LineData; now: number }) {
  const [receiptOf, setReceiptOf] = useState<number | null>(null);
  const shown = data.spends.find(({ spend }) => spend.spendId === receiptOf);

  if (data.spends.length === 0) {
    return (
      <EmptyState icon={<WalletCards size={20} />} title="Nothing spent yet">
        When the line is open, each payment at a merchant QR shows here with its status and the hashes
        behind it.
      </EmptyState>
    );
  }
  return (
    <>
      <ul className="rows">
        {data.spends.map(({ spend, pay }) => (
          <li key={spend.spendId} className="card card--tight row">
            <div className="row__lead">
              <span className="row__figure num">
                {formatUsdc(spend.amount)} <span className="stat__unit">USDC</span>
              </span>
              <SpendStatusChip status={spendState(spend, pay)} />
            </div>
            <p className="row__meta">
              Spend #{spend.spendId} · <Time ms={spend.timeMs} now={now} /> · order{" "}
              <span className="mono" title={spend.orderRef}>
                {shortId(spend.orderRef, 8, 4)}
              </span>
            </p>
            <div className="row__txs">
              <TxSlot name="Spend" hash={spend.txHash} />
              <TxSlot name="Payment" hash={pay?.paymentTxHash} />
              <TxSlot name={spend.status === "refunded" ? "Refund" : "Settle"} hash={pay?.settleTxHash} />
            </div>
            <Button small onClick={() => setReceiptOf(spend.spendId)}>
              <Receipt size={14} aria-hidden="true" />
              Receipt<span className="sr-only"> of spend #{spend.spendId}</span>
            </Button>
          </li>
        ))}
      </ul>
      <Dialog
        open={shown !== undefined}
        onClose={() => setReceiptOf(null)}
        title={shown === undefined ? "Receipt" : `Receipt · spend #${shown.spend.spendId}`}
      >
        {shown === undefined ? null : <SpendReceipt spend={shown.spend} pay={shown.pay} names={data.names} />}
      </Dialog>
    </>
  );
}

const degrees = (e6: number, positive: string, negative: string): string =>
  `${formatUnits(Math.abs(e6), 6, { min: 2, max: 3 })}°${e6 < 0 ? negative : positive}`;

function QuakeLine({ quake }: { quake: Quake }) {
  return (
    <>
      {formatMoment(quake.timeMs)} · {degrees(quake.latE6, "N", "S")} {degrees(quake.lonE6, "E", "W")} · depth{" "}
      {formatUnits(quake.depthM, 3, { min: 0, max: 0 })} km
    </>
  );
}

export function UnlocksPanel({ data, now }: { data: LineData; now: number }) {
  if (data.unlocks.length === 0) {
    return (
      <EmptyState icon={<Activity size={20} />} title="Never unlocked">
        This line has been on standby since it was created. It opens when a confirmed quake that meets the
        rule is confirmed by the quake watchers.
      </EmptyState>
    );
  }
  return (
    <ul className="rows">
      {data.unlocks.map(({ unlock, quake }) => {
        const openNow = unlock.openUntil * 1000 > now;
        return (
          <li key={unlock.txHash} className="card card--tight row row--unlock">
            <div className="row__lead">
              <span className="row__figure num">
                {quake === null ? "M?" : `M${formatUnits(quake.magX10, 1, { min: 1, max: 1 })}`}
              </span>
              {openNow ? (
                <Chip tone="accent" icon={<LockOpen size={12} aria-hidden="true" />}>
                  Open now
                </Chip>
              ) : (
                <Chip>Closed</Chip>
              )}
            </div>
            <div className="row__meta row__meta--stack">
              <p>
                Quake <span className="mono">{unlock.quakeId}</span>
                {quake === null ? " · the registry no longer answers for it" : null}
              </p>
              {quake === null ? null : (
                <p>
                  <QuakeLine quake={quake} />
                </p>
              )}
              {quake !== null && isReplay(quake, data.line) ? (
                <p>
                  <ReplayLabel quake={quake} />
                </p>
              ) : null}
            </div>
            <p className="row__meta">
              Unlocked <Time ms={unlock.timeMs} now={now} />, {openNow ? "open" : "was open"} until{" "}
              {formatMoment(unlock.openUntil * 1000)}
            </p>
            <div className="row__txs">
              <TxSlot name="Unlock" hash={unlock.txHash} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
