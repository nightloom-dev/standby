// The payers of a line: each cap in the payer's own currency with its USDC value and the
// Reflector price behind it, the live allowance and balance, and the fairness ledger.
import { Clock, TriangleExclamationPoint, Users } from "lucide-react";
import { capInUsdc, formatCap, formatDelta, formatPercent, formatPrice, formatUsdc } from "../amounts/index.ts";
import type { FxPrice, Payer } from "../ports.ts";
import { AddressLink } from "../receipts/index.tsx";
import { Chip, EmptyState, formatClock, formatRelative } from "../ui/index.ts";
import type { LineData } from "./line-data.ts";

/** The contract refuses a price older than this (line.md §4). */
const STALE_AFTER_S = 900;

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function Rate({ payer, price, now }: { payer: Payer; price: FxPrice | null; now: number }) {
  const { currency } = payer.cap;
  if (currency === "USD") return <span className="muted">1 USD counts as 1 USDC; no oracle is asked.</span>;
  if (price === null) {
    return (
      <Chip tone="warn" icon={<TriangleExclamationPoint size={12} aria-hidden="true" />}>
        No Reflector price for {currency}
      </Chip>
    );
  }
  const priceMs = price.timestamp * 1000;
  return (
    <>
      1 {currency} = {formatPrice(price)} USD
      <small>
        {formatClock(priceMs, true)}, {formatRelative(priceMs, now)}
      </small>
      {now - priceMs > STALE_AFTER_S * 1000 ? (
        <Chip tone="pend" icon={<Clock size={12} aria-hidden="true" />}>
          Stale: older than 15 min
        </Chip>
      ) : null}
    </>
  );
}

export function Payers({ data, now }: { data: LineData; now: number }) {
  const { payers, prices, names } = data;
  const currencies = new Set(payers.map((payer) => payer.cap.currency)).size;
  const totalWeight = payers.reduce((sum, payer) => sum + payer.weightBps, 0);
  return (
    <section className="line__sec" aria-labelledby="payers-title">
      <div className="line__sec-head">
        <h2 id="payers-title">
          {payers.length} {payers.length === 1 ? "payer" : "payers"}, {WORDS[currencies] ?? currencies}{" "}
          {currencies === 1 ? "currency" : "currencies"}
        </h2>
        <p>Each cap is in the payer&rsquo;s own money, valued in USDC at the Reflector price.</p>
      </div>
      {payers.length === 0 ? (
        <EmptyState icon={<Users size={20} />} title="Nobody has joined yet">
          A line needs at least one payer before it can open. Each one sets a cap in their own currency and
          approves the line to draw USDC up to it.
        </EmptyState>
      ) : (
        <table className="line__table" aria-labelledby="payers-title">
          <thead>
            <tr>
              <th scope="col">Payer</th>
              <th scope="col">Weight</th>
              <th scope="col">Cap</th>
              <th scope="col" className="hide-sm">
                In USDC
              </th>
              <th scope="col" className="hide-md">
                Reflector rate
              </th>
              <th scope="col" className="r hide-sm">
                Allowance
              </th>
              <th scope="col" className="r">
                Balance
              </th>
            </tr>
          </thead>
          <tbody>
            {payers.map((payer) => {
              const price = prices[payer.cap.currency] ?? null;
              const usdc = capInUsdc(payer.cap, price);
              return (
                <tr key={payer.payer} className="payer">
                  <th scope="row">
                    <AddressLink address={payer.payer} names={names} />
                  </th>
                  <td className="num">{formatPercent(payer.weightBps, totalWeight)}%</td>
                  <td className="num">{formatCap(payer.cap)}</td>
                  <td className="num hide-sm">{usdc === null ? "—" : `≈ ${formatUsdc(usdc)}`}</td>
                  <td className="num hide-md line__rate">
                    <Rate payer={payer} price={price} now={now} />
                  </td>
                  <td className="num r hide-sm">{formatUsdc(payer.allowance)}</td>
                  <td className="num r">
                    {BigInt(payer.balance) === 0n ? (
                      <Chip tone="warn" icon={<TriangleExclamationPoint size={12} aria-hidden="true" />}>
                        Empty
                      </Chip>
                    ) : null}{" "}
                    {formatUsdc(payer.balance)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Two bars, one segment per payer: the share each should carry by weight, and what each has drawn. */
function FairBars({ data }: { data: LineData }) {
  const { payers, ledger } = data;
  const drawn = ledger.map((entry) => BigInt(entry.drawn));
  const total = drawn.reduce((sum, each) => sum + each, 0n);
  if (total === 0n) return null;
  const even = ledger.every((entry) => BigInt(entry.delta) === 0n);
  const drawnOf = (address: string): bigint => BigInt(ledger.find((entry) => entry.payer === address)?.drawn ?? "0");
  return (
    <div className="fair">
      <span className="label">By weight</span>
      <span className="fair__bar" aria-hidden="true">
        {payers.map((payer) => (
          <span key={payer.payer} style={{ flexGrow: payer.weightBps }} />
        ))}
      </span>
      <span className="label">Drawn</span>
      <span className="fair__bar" aria-hidden="true">
        {payers.map((payer) => (
          // Basis points of the total: a number, where the stroops would overflow a flex weight.
          <span key={payer.payer} style={{ flexGrow: Number((drawnOf(payer.payer) * 10_000n) / total) }} />
        ))}
      </span>
      <p className="fair__note muted">
        {even
          ? "The two bars line up: nobody has covered for anyone yet."
          : "Where the bars differ, someone covered for another: the difference column says by how much."}
      </p>
    </div>
  );
}

export function Ledger({ data }: { data: LineData }) {
  const { ledger, names } = data;
  if (ledger.length === 0) return null;
  const drawn = ledger.reduce((sum, entry) => sum + BigInt(entry.drawn), 0n);
  const difference = ledger.reduce((sum, entry) => sum + BigInt(entry.delta), 0n);
  return (
    <section className="line__sec" aria-labelledby="ledger-title">
      <div className="line__sec-head">
        <h2 id="ledger-title">Fairness ledger</h2>
        <p>
          What each payer has covered above (+) or below (−) their share by weight, when someone&rsquo;s wallet or
          cap fell short. It always sums to zero; refunded spends are not counted.
        </p>
      </div>
      <table className="line__table ledger__table" aria-labelledby="ledger-title">
        <thead>
          <tr>
            <th scope="col">Payer</th>
            <th scope="col" className="r">
              Drawn
            </th>
            <th scope="col" className="r">
              Fair share
            </th>
            <th scope="col" className="r">
              Difference
            </th>
          </tr>
        </thead>
        <tbody>
          {ledger.map((entry) => (
            <tr key={entry.payer}>
              <th scope="row">
                <AddressLink address={entry.payer} names={names} />
              </th>
              <td className="num r">{formatUsdc(entry.drawn)}</td>
              <td className="num r faint">{formatUsdc(BigInt(entry.drawn) - BigInt(entry.delta))}</td>
              <td className="num r">{formatDelta(entry.delta)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total, USDC</th>
            <td className="num r">{formatUsdc(drawn)}</td>
            <td className="num r">{formatUsdc(drawn - difference)}</td>
            <td className="num r">{formatDelta(difference.toString())}</td>
          </tr>
        </tfoot>
      </table>
      <FairBars data={data} />
    </section>
  );
}
