// Mom pays a merchant from the open line (server-api.md §7): scan the QR and type the amount,
// read Gaian's quote with each sibling's share, confirm with the passkey, then the receipt with
// the spend, the payment and the settle or refund, each on stellar.expert.
import type { PayQuoteResponse, PayStatusResponse, RateResponse } from "@standby/api";
import { ArrowLeft, Fingerprint, QrCode, RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { formatFiat, formatUsdc, parseUnits } from "../amounts/index.ts";
import { type Spend, usePorts } from "../ports.ts";
import { AddressLink, SpendReceipt, spendState } from "../receipts/index.tsx";
import { QrInput } from "../scan/index.tsx";
import { Button, Card, Checkbox, Field, type StepState, Steps, StepTitle, useNow } from "../ui/index.ts";
import { type LineData, zeroShareNote } from "./line-data.ts";
import { ActionError, useAction } from "./load.tsx";
import { isSigned, newPayment, pay, type Payment, type PayStep } from "./payment.ts";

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

/** Verified Gaian sandbox QR Ph merchant string (TEST PHARMACY, General Santos) for quick testing. */
const SANDBOX_QR =
  "00020101021128520011ph.ppmi.p2m0111GXCHPHM2XXX03182170200000123456785204591253036085802PH5913TEST PHARMACY6014GENERAL SANTOS6304C4CA";
const SANDBOX_AMOUNT = "100";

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
        <Button
          small
          tone="ghost"
          onClick={() => {
            setQr(SANDBOX_QR);
            if (amount === "") setAmount(SANDBOX_AMOUNT);
          }}
        >
          <QrCode size={14} aria-hidden="true" />
          Use sandbox pharmacy QR ({SANDBOX_AMOUNT} {rate.fiatCurrency})
        </Button>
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
        <Checkbox label="Sandbox: ask Gaian to fail this payout" checked={fail} onChange={(event) => setFail(event.target.checked)} />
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
  /** Back to the QR: only while the passkey has not been asked, or once the spend is lost. */
  onBack: () => void;
  /** Back to mom's line, once the passkey was asked: money may be moving. */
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
  const signed = isSigned(payment.current);
  // Before the passkey, or after a failure that sent nothing, an expired quote needs a new one.
  const expired = left === 0 && (step === null || (error !== null && !signed));
  const code = error?.code;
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
  // A failed signature is watched for in the signing row: it may still land.
  const at = STEPS.findIndex((each) => each.step === (step === "watch" ? "sign" : step));
  const stateOf = (index: number): StepState => (index < at ? "done" : index > at ? "todo" : error !== null ? "failed" : "busy");

  return (
    <Card className="step">
      <StepTitle>
        <span className="sr-only">Pay </span>
        <span className="pay-title__fig num">{formatFiat(quote.fiatAmount, quote.fiatCurrency)}</span>
        <span className="pay-title__to">
          {" "}
          to <b>{quote.beneficiaryName ?? "the merchant"}</b>?
        </span>
      </StepTitle>
      <dl className="quote">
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
        <caption>
          <span className="label">Drawn from each payer, in one transaction</span>
          <span className="split" aria-hidden="true">
            {quote.shares.map((share) => (
              <span key={share.payer} style={{ flexGrow: Number(share.amount) }} />
            ))}
          </span>
        </caption>
        <tbody>
          {quote.shares.map((share) => (
            <tr key={share.payer}>
              <th scope="row">
                <span className="split__swatch" aria-hidden="true" />
                <AddressLink address={share.payer} names={data.names} />
              </th>
              <td className="num">{formatUsdc(share.amount, 7)}</td>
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
        <Steps
          label="Paying"
          items={STEPS.map(({ step: each, label }, index) => ({
            label: each === "sign" && step === "watch" ? "Looking on-chain for the spend your passkey signed" : label,
            state: stateOf(index),
          }))}
        />
      )}
      {fail ? (
        <p className="faint">
          Sandbox: Gaian is asked to fail this payout after our payment reaches it. Gaian keeps that USDC, so Standby
          advances the refund.
        </p>
      ) : null}
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        {expired || code === "SPEND_LOST" ? (
          <Button tone="primary" onClick={onBack}>
            <RotateCcw size={16} aria-hidden="true" />
            Get a new quote
          </Button>
        ) : code === "ORDER_CLOSED" ? null : (
          <Button tone="primary" busy={busy} disabled={step !== null && error === null} onClick={confirm}>
            <Fingerprint size={16} aria-hidden="true" />
            {error === null ? "Confirm with passkey" : "Try again"}
          </Button>
        )}
        <Button tone="ghost" disabled={busy && step !== "watch" && step !== "poll"} onClick={signed ? onLeave : onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {signed ? "Back to my line" : "Back"}
        </Button>
      </div>
    </Card>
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
  const state = spendState(spend, pay);
  return (
    <Card className="step">
      <StepTitle>
        {state === "paid"
          ? `Paid ${formatFiat(quote.fiatAmount, quote.fiatCurrency)} to ${quote.beneficiaryName ?? "the merchant"}`
          : state === "refunded"
            ? "The payout failed, and each share went back"
            : state === "review"
              ? "Gaian closed the order, and it needs review"
              : "Gaian is still working on it"}
      </StepTitle>
      {state === "pending" ? (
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
