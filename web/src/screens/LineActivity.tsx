// What happened on a line, on-chain: spends with their receipts and unlocks with the REPLAY label
// of AC-07, as one list newest first, or one kind at a time.
import { Activity as ActivityIcon, LockOpen, Receipt, WalletCards } from "lucide-react";
import { type ReactNode, useState } from "react";
import { formatUnits, formatUsdc } from "../amounts/index.ts";
import type { Quake } from "../ports.ts";
import { isReplay, ReplayLabel, shortId, SpendReceipt, spendState, SpendStatusChip, TxLink } from "../receipts/index.tsx";
import { Button, Chip, Dialog, EmptyState, formatMoment, TabPanel, Tabs, Time } from "../ui/index.ts";
import type { LineData } from "./line-data.ts";

export type ActivityTab = "all" | "spends" | "unlocks";
type SpendItem = LineData["spends"][number];
type UnlockItem = LineData["unlocks"][number];

function TxSlot({ name, hash }: { name: string; hash: string | null | undefined }) {
  return (
    <span className="row__tx">
      <span className="faint">{name}</span>{" "}
      {hash ? <TxLink hash={hash} label={`${name} transaction`} /> : <span className="faint">—</span>}
    </span>
  );
}

export const degrees = (e6: number, positive: string, negative: string): string =>
  `${formatUnits(Math.abs(e6), 6, { min: 2, max: 3 })}°${e6 < 0 ? negative : positive}`;

function QuakeLine({ quake }: { quake: Quake }) {
  return (
    <>
      {formatMoment(quake.timeMs)} · {degrees(quake.latE6, "N", "S")} {degrees(quake.lonE6, "E", "W")} · depth{" "}
      {formatUnits(quake.depthM, 3, { min: 0, max: 0 })} km
    </>
  );
}

function SpendRow({ item, data, now, onReceipt }: { item: SpendItem; data: LineData; now: number; onReceipt: () => void }) {
  const { spend, pay } = item;
  const shares = spend.shares
    .filter((share) => BigInt(share.amount) > 0n)
    .map((share) => `${formatUsdc(share.amount, 3)} ${data.names[share.payer] ?? shortId(share.payer, 4, 4)}`)
    .join(", ");
  return (
    <li className="row">
      <span className="row__figure num">
        {formatUsdc(spend.amount)}
        <small>USDC</small>
      </span>
      <p className="row__title">Spend #{spend.spendId}</p>
      <SpendStatusChip status={spendState(spend, pay)} />
      <p className="row__meta">
        <Time ms={spend.timeMs} now={now} /> · order{" "}
        <span className="mono" title={spend.orderRef}>
          {shortId(spend.orderRef, 8, 4)}
        </span>
        {shares === "" ? null : ` · ${shares}`}
      </p>
      <div className="row__txs">
        <TxSlot name="Spend" hash={spend.txHash} />
        <TxSlot name="Payment" hash={pay?.paymentTxHash} />
        <TxSlot name={spend.status === "refunded" ? "Refund" : "Settle"} hash={pay?.settleTxHash} />
        <Button small onClick={onReceipt}>
          <Receipt size={14} aria-hidden="true" />
          Receipt<span className="sr-only"> of spend #{spend.spendId}</span>
        </Button>
      </div>
    </li>
  );
}

function UnlockRow({ item, data, now }: { item: UnlockItem; data: LineData; now: number }) {
  const { unlock, quake } = item;
  const openNow = unlock.openUntil * 1000 > now;
  return (
    <li className="row row--unlock">
      <span className={openNow ? "row__figure row__figure--open num" : "row__figure num"}>
        {quake === null ? "M?" : `M${formatUnits(quake.magX10, 1, { min: 1, max: 1 })}`}
      </span>
      <p className="row__title">
        Unlock · quake <span className="mono">{unlock.quakeId}</span>
      </p>
      {openNow ? (
        <Chip tone="accent" icon={<LockOpen size={12} aria-hidden="true" />}>
          Open now
        </Chip>
      ) : (
        <Chip>Closed</Chip>
      )}
      <div className="row__meta row__meta--stack">
        {quake === null ? (
          <p>The registry no longer answers for this quake.</p>
        ) : (
          <p>
            <QuakeLine quake={quake} />
          </p>
        )}
        {quake !== null && isReplay(quake, data.line) ? (
          <p>
            <ReplayLabel quake={quake} />
          </p>
        ) : null}
        <p>
          Unlocked <Time ms={unlock.timeMs} now={now} />, {openNow ? "open" : "was open"} until{" "}
          {formatMoment(unlock.openUntil * 1000)}
        </p>
      </div>
      <div className="row__txs">
        <TxSlot name="Unlock" hash={unlock.txHash} />
      </div>
    </li>
  );
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export function Activity({
  data,
  now,
  tab,
  onTab,
}: {
  data: LineData;
  now: number;
  tab: ActivityTab;
  onTab: (tab: ActivityTab) => void;
}) {
  const [receiptOf, setReceiptOf] = useState<number | null>(null);
  const shown = data.spends.find(({ spend }) => spend.spendId === receiptOf);
  const { spends, unlocks } = data;

  // Both lists come newest first; the merged one is too.
  const rows: { timeMs: number; node: ReactNode }[] = [
    ...(tab === "unlocks"
      ? []
      : spends.map((item) => ({
          timeMs: item.spend.timeMs,
          node: (
            <SpendRow
              key={`spend-${item.spend.spendId}`}
              item={item}
              data={data}
              now={now}
              onReceipt={() => setReceiptOf(item.spend.spendId)}
            />
          ),
        }))),
    ...(tab === "spends"
      ? []
      : unlocks.map((item) => ({
          timeMs: item.unlock.timeMs,
          node: <UnlockRow key={`unlock-${item.unlock.txHash}`} item={item} data={data} now={now} />,
        }))),
  ].sort((a, b) => b.timeMs - a.timeMs);

  let empty: ReactNode = null;
  if (rows.length === 0 && tab === "unlocks") {
    empty = (
      <EmptyState icon={<ActivityIcon size={20} />} title="Never unlocked">
        This line has been on standby since it was created. It opens when a confirmed quake that meets the
        rule is confirmed by the quake watchers.
      </EmptyState>
    );
  } else if (rows.length === 0) {
    empty = (
      <EmptyState icon={<WalletCards size={20} />} title="Nothing spent yet">
        When the line is open, each payment at a merchant QR shows here with its status and the hashes
        behind it.
      </EmptyState>
    );
  }

  return (
    <section className="line__sec" aria-labelledby="activity-title">
      <div className="line__sec-head">
        <h2 id="activity-title">On-chain activity</h2>
        <p>
          {count(spends.length, "spend")}, {count(unlocks.length, "unlock")}. Every row links to stellar.expert.
        </p>
      </div>
      <Tabs<ActivityTab>
        name="line"
        label="On-chain activity"
        value={tab}
        onChange={onTab}
        items={[
          { value: "all", label: "All", count: spends.length + unlocks.length },
          { value: "spends", label: "Spends", count: spends.length },
          { value: "unlocks", label: "Unlocks", count: unlocks.length },
        ]}
      />
      <TabPanel name="line" value={tab}>
        {empty ?? <ol className="rows">{rows.map((row) => row.node)}</ol>}
      </TabPanel>
      <Dialog
        open={shown !== undefined}
        onClose={() => setReceiptOf(null)}
        title={shown === undefined ? "Receipt" : `Receipt · spend #${shown.spend.spendId}`}
      >
        {shown === undefined ? null : <SpendReceipt spend={shown.spend} pay={shown.pay} names={data.names} />}
      </Dialog>
    </section>
  );
}
