// Mom pays a merchant from the open line (server-api.md §7): scan the QR and type the amount,
// read Gaian's quote with each sibling's share, confirm with the passkey, then the receipt with
// the spend, the payment and the settle or refund, each on stellar.expert.
import type { PayQuoteResponse, PayStatusResponse, RateResponse } from "@standby/api";
import { ArrowLeft, Fingerprint, QrCode, RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { formatFiat, formatUsdc, parseUnits } from "../amounts/index.ts";
import { type Spend, usePorts } from "../ports.ts";
import { AddressLink, ReceiptRow, shortId, SpendReceipt } from "../receipts/index.tsx";
import { QrInput } from "../scan/index.tsx";
import { Button, Card, Checkbox, Field, type StepState, Steps, StepTitle, useNow } from "../ui/index.ts";
import { type LineData, zeroShareNote } from "./line-data.ts";
import { ActionError, useAction } from "./load.tsx";
import { newPayment, pay, type Payment, type PayStep } from "./payment.ts";

const STEPS: { step: PayStep; label: string }[] = [
  { step: "order", label: "Placing the order with Gaian" },
  { step: "sign", label: "Signing the spend with your passkey" },
  { step: "send", label: "Paying the merchant through Gaian" },
  { step: "poll", label: "Waiting for Gaian to finish" },
];

type Stage =
  | { name: "scan" }
  | { name: "quote"; quote: PayQuoteResponse; fail: boolean }
  | { name: "receipt"; quote: PayQuoteResponse; spend: Spend; pay: PayStatusResponse | null };

function Scan({ lineId, rate, onQuote, onCancel }: { lineId: number; rate: RateResponse; onQuote: (quote: PayQuoteResponse, fail: boolean) => void; onCancel: () => void }) {
  const ports = usePorts();
  const { busy, error, run } = useAction();
  const [qr, setQr] = useState("");
  const [amount, setAmount] = useState("");
  const [fail, setFail] = useState(false);
  const [tried, setTried] = useState(false);
  const fiat = parseUnits(amount, 2);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setTried(true);
    if (qr.trim() === "" || fiat === null || fiat === 0n) return;
    run(async () => onQuote(await ports.payQuote({ lineId, qrString: qr.trim(), fiatAmount: amount.replace(/\.$/, "") }), fail));
  };
  return (
    <Card className="step">
      <span className="step__icon" aria-hidden="true">
        <QrCode size={22} />
      </span>
      <StepTitle>Scan the merchant&rsquo;s QR</StepTitle>
      <form className="pay-form" onSubmit={submit} noValidate>
        <QrInput value={qr} onChange={setQr} />
        {tried && qr.trim() === "" ? <p className="field__note field__note--error">Scan or paste the merchant&rsquo;s QR first.</p> : null}
        <Field
          label={`Amount in ${rate.fiatCurrency}`}
          prefix={rate.fiatCurrency}
          inputMode="decimal"
          autoComplete="off"
          placeholder="1500"
          value={amount}
          onChange={(event) => setAmount(event.target.value.trim())}
          error={tried && (fiat === null || fiat === 0n) ? "An amount above zero, with at most two decimals." : null}
          hint="What the merchant asks for. The quote shows it in USDC with Gaian's fees."
        />
        <Checkbox label="Sandbox: make this payout fail, to see the refund" checked={fail} onChange={(event) => setFail(event.target.checked)} />
        {error === null ? null : <ActionError error={error} />}
        <div className="step__actions">
          <Button type="submit" tone="primary" busy={busy}>
            Get a quote
          </Button>
          <Button tone="ghost" onClick={onCancel}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Quote({
  quote,
  fail,
  data,
  onTrail,
  onPaid,
  onBack,
  onLeave,
}: {
  quote: PayQuoteResponse;
  fail: boolean;
  data: LineData;
  onTrail: (payment: Payment) => void;
  onPaid: (spend: Spend, pay: PayStatusResponse | null) => void;
  /** Back to the QR, while nothing has been signed. */
  onBack: () => void;
  /** Back to mom's line, once the spend is on-chain. */
  onLeave: () => void;
}) {
  const ports = usePorts();
  const now = useNow(1000);
  const { busy, error, run } = useAction();
  const [step, setStep] = useState<PayStep | null>(null);
  // What is done stays done: a retry runs only what is left (payment.ts).
  const payment = useRef<Payment>(newPayment());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const left = Math.max(0, Math.ceil((quote.expiresAtMs - now) / 1000));
  const expired = left === 0 && step === null;
  const signed = payment.current.spendTxHash !== null;
  const note = zeroShareNote(quote.shares, data);

  const confirm = () =>
    run(async () => {
      const done = await pay(ports, { lineId: data.line.lineId, quoteId: quote.quoteId, fail }, payment.current, {
        onStep: (next) => {
          setStep(next);
          onTrail({ ...payment.current });
        },
        alive: () => alive.current,
      });
      if (alive.current) onPaid(done.spend, done.pay);
    });
  const at = STEPS.findIndex((each) => each.step === step);
  const stateOf = (index: number): StepState => (index < at ? "done" : index > at ? "todo" : error !== null ? "failed" : "busy");

  return (
    <Card className="step">
      <StepTitle>
        Pay {formatFiat(quote.fiatAmount, quote.fiatCurrency)} to {quote.beneficiaryName ?? "the merchant"}?
      </StepTitle>
      <dl className="quote">
        <div>
          <dt>Merchant</dt>
          <dd>{quote.beneficiaryName ?? "Not named by the QR"}</dd>
        </div>
        <div>
          <dt>Rate</dt>
          <dd className="num">1 USDC = {formatFiat(quote.exchangeRate, quote.fiatCurrency)}</dd>
        </div>
        <div>
          <dt>Gaian protocol fee</dt>
          <dd className="num">{quote.protocolFeeUsd} USD</dd>
        </div>
        <div>
          <dt>Gaian minimum fee</dt>
          <dd className="num">{quote.minimumFeeUsd} USD</dd>
        </div>
        <div className="quote__total">
          <dt>From the family&rsquo;s line</dt>
          <dd className="num">{formatUsdc(quote.amountStroops, 7)} USDC</dd>
        </div>
      </dl>
      <table className="quote__shares">
        <caption className="label">Drawn from each payer, in one transaction</caption>
        <tbody>
          {quote.shares.map((share) => (
            <tr key={share.payer}>
              <th scope="row">
                <AddressLink address={share.payer} names={data.names} />
              </th>
              <td className="num">{formatUsdc(share.amount, 7)} USDC</td>
            </tr>
          ))}
        </tbody>
      </table>
      {note === null ? null : <p className="muted">{note}</p>}
      {step === null ? (
        <p className={expired ? "field__note field__note--error" : "faint"} aria-live="polite">
          {expired ? "This quote has expired." : `Gaian holds this quote for ${left} s.`}
        </p>
      ) : (
        <Steps label="Paying" items={STEPS.map(({ label }, index) => ({ label, state: stateOf(index) }))} />
      )}
      {fail ? <p className="faint">Sandbox: this payout is set to fail, so the family is refunded.</p> : null}
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        {expired ? (
          <Button tone="primary" onClick={onBack}>
            <RotateCcw size={16} aria-hidden="true" />
            Get a new quote
          </Button>
        ) : (
          <Button tone="primary" busy={busy} disabled={step !== null && error === null} onClick={confirm}>
            <Fingerprint size={16} aria-hidden="true" />
            {error === null ? "Confirm with passkey" : "Try again"}
          </Button>
        )}
        <Button tone="ghost" disabled={busy && step !== "poll"} onClick={signed ? onLeave : onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {signed ? "Back to my line" : "Back"}
        </Button>
      </div>
    </Card>
  );
}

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
      {status === null ? null : <p className="faint">Gaian says &ldquo;{status.statusLabel}&rdquo;</p>}
    </section>
  );
}

export function MomPay({
  data,
  rate,
  onTrail,
  onMoved,
  onDone,
}: {
  data: LineData;
  rate: RateResponse;
  /** The payment so far, for the column beside; null when there is none. */
  onTrail: (payment: Payment | null) => void;
  /** Money moved: read the line again. */
  onMoved: () => void;
  onDone: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "scan" });
  const lineId = data.line.lineId;
  if (stage.name === "scan") {
    return <Scan lineId={lineId} rate={rate} onQuote={(quote, fail) => setStage({ name: "quote", quote, fail })} onCancel={onDone} />;
  }
  if (stage.name === "quote") {
    return (
      <Quote
        quote={stage.quote}
        fail={stage.fail}
        data={data}
        onTrail={onTrail}
        onPaid={(spend, pay) => {
          setStage({ name: "receipt", quote: stage.quote, spend, pay });
          onMoved();
        }}
        onBack={() => {
          onTrail(null);
          setStage({ name: "scan" });
        }}
        onLeave={() => {
          onMoved();
          onDone();
        }}
      />
    );
  }
  const { quote, spend, pay } = stage;
  const note = zeroShareNote(spend.shares, data);
  return (
    <Card className="step">
      <StepTitle>
        {spend.status === "paid"
          ? `Paid ${formatFiat(quote.fiatAmount, quote.fiatCurrency)} to ${quote.beneficiaryName ?? "the merchant"}`
          : spend.status === "refunded"
            ? "The payout failed, and the family got every share back"
            : "Gaian is still working on it"}
      </StepTitle>
      {spend.status === "pending" ? (
        <p className="muted">The spend is on-chain. Gaian has not finished yet; the family line shows the outcome once it has.</p>
      ) : null}
      <SpendReceipt spend={spend} pay={pay} names={data.names} />
      {note === null ? null : <p className="muted">{note}</p>}
      <div className="step__actions">
        <Button tone="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </Card>
  );
}
