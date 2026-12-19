// Receipts: every hash and address on screen links to stellar.expert (testnet), a spend shows
// who paid what, and an unlock that used an event older than its line is labelled REPLAY.
import type { PayStatusResponse } from "@standby/api";
import { ArrowUpRight, CircleCheck, Clock, Hand, Undo2 } from "lucide-react";
import { formatDelta, formatUsdc } from "../amounts/index.ts";
import type { Spend, SpendStatus } from "../ports.ts";
import { Chip, formatDate } from "../ui/index.ts";
import "./receipts.css";

const EXPLORER = "https://stellar.expert/explorer/testnet";

export const explorerUrl = {
  tx: (hash: string): string => `${EXPLORER}/tx/${hash}`,
  /** A `C…` address is a contract (a passkey smart account included); a `G…` address is an account. */
  address: (address: string): string =>
    `${EXPLORER}/${address.startsWith("C") ? "contract" : "account"}/${address}`,
};

/** A hash or an address shortened for people: "9f2c41…ab12". Short values stay whole. */
export function shortId(value: string, head = 6, tail = 4): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/**
 * AC-07: an unlock is a replay when its quake is older than the line itself.
 * Both times are on-chain: `Quake.time_ms` and `LineView.created_ms`.
 */
export function isReplay(quake: { timeMs: number }, line: { createdMs: number }): boolean {
  return quake.timeMs < line.createdMs;
}

/** The label AC-07 fixes: "REPLAY · real event us7000u6t1 · 14 Dec 2026". */
export function replayText(quake: { quakeId: string; timeMs: number }): string {
  return `REPLAY · real event ${quake.quakeId} · ${formatDate(quake.timeMs)}`;
}

export function ReplayLabel({ quake }: { quake: { quakeId: string; timeMs: number } }) {
  return (
    <span className="replay" title={replayText(quake)}>
      <span className="replay__tag">REPLAY</span>
      <span>
        real event <span className="mono">{quake.quakeId}</span> · {formatDate(quake.timeMs)}
      </span>
    </span>
  );
}

/** A transaction as a link to stellar.expert. The accessible name says which transaction it is. */
export function TxLink({ hash, label }: { hash: string; label: string }) {
  return (
    <a className="ext mono" href={explorerUrl.tx(hash)} target="_blank" rel="noreferrer" title={hash}>
      <span className="sr-only">{label}: </span>
      {shortId(hash)}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

/** An address as a link to stellar.expert, under its display name when it has one. */
export function AddressLink({ address, names = {} }: { address: string; names?: Record<string, string> }) {
  const name = names[address];
  return (
    <span className="party">
      {name === undefined ? null : <span className="party__name">{name}</span>}
      <a className="ext mono" href={explorerUrl.address(address)} target="_blank" rel="noreferrer" title={address}>
        {shortId(address, 4, 4)}
        <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </span>
  );
}

const SPEND_STATUS = {
  pending: { tone: "warn", label: "Pending", Icon: Clock },
  paid: { tone: "ok", label: "Paid", Icon: CircleCheck },
  refunded: { tone: "neutral", label: "Refunded", Icon: Undo2 },
  review: { tone: "warn", label: "Needs review", Icon: Hand },
} as const;

/**
 * A spend as people should read it: its on-chain status, or "review" while it is pending and the
 * server says so: Gaian closed the order, and our payment went out or Gaian's transaction no
 * longer passes the checks (server-api.md §4). The shares stay held until a person settles it.
 */
export function spendState(spend: Pick<Spend, "status">, pay: PayStatusResponse | null): SpendStatus | "review" {
  return spend.status === "pending" && pay?.outcome === "review" ? "review" : spend.status;
}

/**
 * One line under a spend that needs review: why, and who acts. `paymentTxHash` is set only once
 * our payment landed; without it, review means Gaian's transaction failed the checks.
 */
export function reviewNote(pay: PayStatusResponse | null): string {
  const why = pay?.paymentTxHash
    ? "Gaian closed the order after our payment to it went out."
    : "Gaian closed the order, and its transaction no longer passes our checks, so it cannot be told whether money left.";
  return `${why} The family's shares stay held until a person settles it with Gaian.`;
}

/**
 * One line under a refund that Standby advanced: Gaian failed the payout after our payment
 * landed and kept the USDC (Day-1 check 1c). Null for a refund of a payment that never landed.
 */
export function refundNote(pay: PayStatusResponse | null): string | null {
  return pay?.outcome === "refunded" && pay.paymentTxHash !== null
    ? "The payout failed after our payment reached Gaian. Standby advanced the refund: each share is back with its payer."
    : null;
}

export function SpendStatusChip({ status }: { status: SpendStatus | "review" }) {
  const { tone, label, Icon } = SPEND_STATUS[status];
  return (
    <Chip tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
      {label}
    </Chip>
  );
}

/** One transaction of a receipt: its role, then its link, or "not yet". Lives in a `dl`. */
export function ReceiptRow({ label, hash }: { label: string; hash: string | null | undefined }) {
  return (
    <div className="receipt__row">
      <dt>{label}</dt>
      <dd>{hash ? <TxLink hash={hash} label={label} /> : <span className="faint">not yet</span>}</dd>
    </div>
  );
}

/**
 * The receipt of one spend: each payer's share against their fair share, then the three
 * transactions of AC-08. `pay` is the server's view of the order; null when it could not be read.
 */
export function SpendReceipt({
  spend,
  pay,
  names,
}: {
  spend: Spend;
  pay: PayStatusResponse | null;
  names: Record<string, string>;
}) {
  const refunded = spend.status === "refunded";
  const state = spendState(spend, pay);
  const advanced = refundNote(pay);
  // A payer whose share is zero gets no transfer in the spend.
  const transfers = spend.shares.filter((share) => BigInt(share.amount) > 0n).length;
  return (
    <div className="receipt">
      <div className="receipt__total">
        <span className="receipt__amount num">
          {formatUsdc(spend.amount, 7)} <span className="stat__unit">USDC</span>
        </span>
        <SpendStatusChip status={state} />
      </div>
      {state === "review" ? <p className="muted">{reviewNote(pay)}</p> : null}
      {advanced === null ? null : <p className="muted">{advanced}</p>}
      <p className="muted">
        Order <span className="mono">{spend.orderRef}</span>
        {pay === null ? null : <> · Gaian says “{pay.statusLabel}”</>}
      </p>

      <table className="receipt__shares">
        <caption className="label">{refunded ? "Returned to each payer" : "Drawn from each payer"}</caption>
        <thead>
          <tr>
            <th scope="col">Payer</th>
            <th scope="col">Share</th>
            <th scope="col">Against fair share</th>
          </tr>
        </thead>
        <tbody>
          {spend.shares.map((share) => (
            <tr key={share.payer}>
              <th scope="row">
                <AddressLink address={share.payer} names={names} />
              </th>
              <td className="num">{formatUsdc(share.amount, 7)}</td>
              <td className="num muted">{formatDelta((BigInt(share.amount) - BigInt(share.fair)).toString())}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="receipt__rows">
        <ReceiptRow label={`Spend transaction, ${transfers} ${transfers === 1 ? "transfer" : "transfers"}`} hash={spend.txHash} />
        <ReceiptRow label="Gaian payment transaction" hash={pay?.paymentTxHash} />
        <ReceiptRow label={refunded ? "Refund transaction" : "Settle transaction"} hash={pay?.settleTxHash} />
      </dl>
    </div>
  );
}
