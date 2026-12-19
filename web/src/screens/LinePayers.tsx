// The payers of a line: each cap in the payer's own currency with its USDC value and the
// Reflector price behind it, the live allowance and balance, and the fairness ledger.
import { Clock, TriangleExclamationPoint, Users } from "lucide-react";
import {
  capInUsdc,
  formatCap,
  formatDelta,
  formatPercent,
  formatPrice,
  formatUsdc,
  fraction,
} from "../amounts/index.ts";
import type { FxPrice, LedgerEntry, Payer } from "../ports.ts";
import { AddressLink } from "../receipts/index.tsx";
import { Card, Chip, EmptyState, formatClock, formatRelative } from "../ui/index.ts";
import type { LineData } from "./line-data.ts";

/** The contract refuses a price older than this (line.md §4). */
const STALE_AFTER_S = 900;

function CapInUsdc({ payer, price, now }: { payer: Payer; price: FxPrice | null; now: number }) {
  const { cap } = payer;
  const usdc = capInUsdc(cap, price);
  if (cap.currency === "USD") {
    return <p className="payer__rate">1 USD counts as 1 USDC; no oracle is asked.</p>;
  }
  if (usdc === null || price === null) {
    return (
      <p className="payer__rate">
        <Chip tone="warn" icon={<TriangleExclamationPoint size={12} aria-hidden="true" />}>
          No Reflector price for {cap.currency}
        </Chip>
      </p>
    );
  }
  const priceMs = price.timestamp * 1000;
  return (
    <>
      <p className="payer__usdc num">
        ≈ {formatUsdc(usdc)} <span className="stat__unit">USDC</span>
      </p>
      <p className="payer__rate">at 1 {cap.currency} = {formatPrice(price)} USD</p>
      <p className="payer__rate">
        Reflector price of {formatClock(priceMs, true)}, {formatRelative(priceMs, now)}{" "}
        {now - priceMs > STALE_AFTER_S * 1000 ? (
          <Chip tone="warn" icon={<Clock size={12} aria-hidden="true" />}>
            Stale: older than 15 min
          </Chip>
        ) : null}
      </p>
    </>
  );
}

function PayerCard({
  payer,
  totalWeight,
  price,
  names,
  now,
}: {
  payer: Payer;
  totalWeight: number;
  price: FxPrice | null;
  names: Record<string, string>;
  now: number;
}) {
  return (
    <Card className="payer">
      <div className="payer__who">
        <AddressLink address={payer.payer} names={names} />
        <span className="payer__weight">{formatPercent(payer.weightBps, totalWeight)}% by weight</span>
      </div>
      <div className="payer__cap">
        <p className="label">Cap</p>
        <p className="payer__amount num">{formatCap(payer.cap)}</p>
        <CapInUsdc payer={payer} price={price} now={now} />
      </div>
      <dl className="payer__funds">
        <div>
          <dt>Allowance to the line</dt>
          <dd className="num">{formatUsdc(payer.allowance)} USDC</dd>
        </div>
        <div>
          <dt>Wallet balance</dt>
          <dd className="num">
            {BigInt(payer.balance) === 0n ? (
              <Chip tone="warn" icon={<TriangleExclamationPoint size={12} aria-hidden="true" />}>
                Empty
              </Chip>
            ) : null}{" "}
            {formatUsdc(payer.balance)} USDC
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function FairnessLedger({ ledger, names }: { ledger: LedgerEntry[]; names: Record<string, string> }) {
  const magnitude = (delta: string): bigint => (BigInt(delta) < 0n ? -BigInt(delta) : BigInt(delta));
  const largest = ledger.reduce((max, entry) => (magnitude(entry.delta) > max ? magnitude(entry.delta) : max), 0n);
  const drawn = ledger.reduce((sum, entry) => sum + BigInt(entry.drawn), 0n);
  const difference = ledger.reduce((sum, entry) => sum + BigInt(entry.delta), 0n);
  return (
    <Card className="ledger">
      <div className="ledger__head">
        <h2 className="card__title" id="ledger-title">Fairness ledger</h2>
        <p className="muted">
          What each payer has covered above (+) or below (−) their share by weight, when someone&rsquo;s
          wallet or cap fell short. It always sums to zero; refunded spends are not counted.
        </p>
      </div>
      <table className="ledger__table" aria-labelledby="ledger-title">
        <thead>
          <tr>
            <th scope="col">Payer</th>
            <th scope="col">Drawn</th>
            <th scope="col">Fair share</th>
            <th scope="col">Difference</th>
          </tr>
        </thead>
        <tbody>
          {ledger.map((entry) => {
            const width = `${fraction(magnitude(entry.delta), largest) * 50}%`;
            const negative = BigInt(entry.delta) < 0n;
            return (
              <tr key={entry.payer}>
                <th scope="row">
                  <AddressLink address={entry.payer} names={names} />
                </th>
                <td className="num">{formatUsdc(entry.drawn)}</td>
                <td className="num muted">{formatUsdc(BigInt(entry.drawn) - BigInt(entry.delta))}</td>
                <td className="num">
                  {formatDelta(entry.delta)}
                  <span className="ledger__bar" aria-hidden="true">
                    <span className={negative ? "ledger__fill ledger__fill--under" : "ledger__fill"} style={{ width }} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total, USDC</th>
            <td className="num">{formatUsdc(drawn)}</td>
            <td className="num muted">{formatUsdc(drawn - difference)}</td>
            <td className="num">{formatDelta(difference.toString())}</td>
          </tr>
        </tfoot>
      </table>
    </Card>
  );
}

export function PayersPanel({ data, now }: { data: LineData; now: number }) {
  const { payers, ledger, prices, names } = data;
  if (payers.length === 0) {
    return (
      <EmptyState icon={<Users size={20} />} title="Nobody has joined yet">
        A line needs at least one payer before it can open. Each one sets a cap in their own currency and
        approves the line to draw USDC up to it.
      </EmptyState>
    );
  }
  const totalWeight = payers.reduce((sum, payer) => sum + payer.weightBps, 0);
  return (
    <div className="line__panel">
      <ul className="payers">
        {payers.map((payer) => (
          <li key={payer.payer}>
            <PayerCard
              payer={payer}
              totalWeight={totalWeight}
              price={prices[payer.cap.currency] ?? null}
              names={names}
              now={now}
            />
          </li>
        ))}
      </ul>
      <FairnessLedger ledger={ledger} names={names} />
    </div>
  );
}
