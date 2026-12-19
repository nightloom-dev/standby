// The column beside mom's payment: its order and transactions as they land, each on stellar.expert.
import { ReceiptRow, shortId, SpendStatusChip } from "../receipts/index.tsx";
import type { Payment } from "./payment.ts";

/** The payment's transactions as they land, each on stellar.expert: the column beside the quote. */
export function PayTrail({ payment }: { payment: Payment }) {
  const { order, status } = payment;
  return (
    <section className="card trail" aria-label="This payment on testnet" aria-live="polite">
      <h2 className="label">This payment on testnet</h2>
      <dl className="receipt__rows">
        <div className="receipt__row">
          <dt>Gaian order</dt>
          <dd>{order === null ? <span className="faint">not yet</span> : <span className="mono">{shortId(order.orderId, 8, 4)}</span>}</dd>
        </div>
        <ReceiptRow label="Spend transaction" hash={payment.spendTxHash} />
        <ReceiptRow label="Gaian payment transaction" hash={payment.paymentTxHash} />
        <ReceiptRow label={status?.outcome === "refunded" ? "Refund transaction" : "Settle transaction"} hash={status?.settleTxHash} />
      </dl>
      {status === null ? null : (
        <p className="faint trail__status">
          {status.outcome === "review" ? <SpendStatusChip status="review" /> : null}
          Gaian says &ldquo;{status.statusLabel}&rdquo;
        </p>
      )}
    </section>
  );
}
