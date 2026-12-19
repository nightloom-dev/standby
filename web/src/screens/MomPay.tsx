// Mom pays a merchant from the open line (server-api.md §7): scan the QR and type the amount,
// read Gaian's quote with each sibling's share, confirm with the passkey, then the receipt with
// the spend, the payment and the settle or refund, each on stellar.expert.
import type { PayQuoteResponse, PayStatusResponse, RateResponse } from "@standby/api";
import { ArrowLeft, Fingerprint, QrCode, RotateCcw } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { formatCap, formatUsdc, parseUnits } from "../amounts/index.ts";
import { PortError, type Spend, usePorts } from "../ports.ts";
import { AddressLink, SpendReceipt } from "../receipts/index.tsx";
import { QrInput } from "../scan/index.tsx";
import { Button, Card, Checkbox, Field, type StepState, Steps, StepTitle, useNow } from "../ui/index.ts";
import { ActionError, useAction } from "./load.tsx";

const POLL_MS = 2000;
const PAY_STEPS = ["Placing the order with Gaian", "Signing the spend with your passkey", "Paying the merchant through Gaian", "Waiting for Gaian to finish"];

type Stage =
  | { name: "scan" }
  | { name: "quote"; quote: PayQuoteResponse; fail: boolean }
  | { name: "receipt"; quote: PayQuoteResponse; spend: Spend; pay: PayStatusResponse };

const money = (decimal: string, currency: string): string =>
  formatCap({ currency, amount: (parseUnits(decimal, 7) ?? 0n).toString() });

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
  lineId,
  quote,
  fail,
  names,
  onPaid,
  onBack,
}: {
  lineId: number;
  quote: PayQuoteResponse;
  fail: boolean;
  names: Record<string, string>;
  onPaid: (spend: Spend, pay: PayStatusResponse) => void;
  onBack: () => void;
}) {
  const ports = usePorts();
  const now = useNow(1000);
  const { busy, error, run } = useAction();
  const [phase, setPhase] = useState(-1);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const left = Math.max(0, Math.ceil((quote.expiresAtMs - now) / 1000));
  const expired = left === 0 && phase < 0;
  const to = quote.beneficiaryName ?? "the merchant";

  const confirm = () =>
    run(async () => {
      setPhase(0);
      const order = await ports.payOrder(fail ? { quoteId: quote.quoteId, simulate: "fail" } : { quoteId: quote.quoteId });
      setPhase(1);
      const spent = await ports.wallet.signAndSubmit({ fn: "spend", lineId, amount: order.amountStroops, orderRef: order.orderId });
      setPhase(2);
      await ports.paySend({ orderId: order.orderId, spendTxHash: spent.txHash });
      setPhase(3);
      let pay = await ports.payStatus(order.orderId);
      while (pay.outcome === "pending" && alive.current) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        pay = await ports.payStatus(order.orderId);
      }
      const spend = (await ports.spends(lineId)).find((each) => each.orderRef === order.orderId);
      if (!spend) throw new PortError("BAD_RESPONSE", `No spend on line ${lineId} for order ${order.orderId}`);
      if (alive.current) onPaid(spend, pay);
    });
  const stateOf = (index: number): StepState =>
    index < phase ? "done" : index > phase ? "todo" : error !== null ? "failed" : "busy";

  return (
    <Card className="step">
      <StepTitle>
        Pay {money(quote.fiatAmount, quote.fiatCurrency)} to {to}?
      </StepTitle>
      <dl className="quote">
        <div>
          <dt>Merchant</dt>
          <dd>{quote.beneficiaryName ?? "Not named by the QR"}</dd>
        </div>
        <div>
          <dt>Rate</dt>
          <dd className="num">1 USDC = {money(quote.exchangeRate, quote.fiatCurrency)}</dd>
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
                <AddressLink address={share.payer} names={names} />
              </th>
              <td className="num">{formatUsdc(share.amount, 7)} USDC</td>
            </tr>
          ))}
        </tbody>
      </table>
      {phase < 0 ? (
        <p className={expired ? "field__note field__note--error" : "faint"} aria-live="polite">
          {expired ? "This quote has expired." : `Gaian holds this quote for ${left} s.`}
        </p>
      ) : (
        <Steps label="Paying" items={PAY_STEPS.map((label, index) => ({ label, state: stateOf(index) }))} />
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
          <Button tone="primary" busy={busy} disabled={phase >= 0 && error === null} onClick={confirm}>
            <Fingerprint size={16} aria-hidden="true" />
            Confirm with passkey
          </Button>
        )}
        <Button tone="ghost" disabled={busy} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Button>
      </div>
    </Card>
  );
}

export function MomPay({
  lineId,
  rate,
  names,
  onDone,
}: {
  lineId: number;
  rate: RateResponse;
  names: Record<string, string>;
  /** Back to mom's line; `changed` when money moved. */
  onDone: (changed: boolean) => void;
}) {
  const [stage, setStage] = useState<Stage>({ name: "scan" });
  if (stage.name === "scan") {
    return <Scan lineId={lineId} rate={rate} onQuote={(quote, fail) => setStage({ name: "quote", quote, fail })} onCancel={() => onDone(false)} />;
  }
  if (stage.name === "quote") {
    return (
      <Quote
        lineId={lineId}
        quote={stage.quote}
        fail={stage.fail}
        names={names}
        onPaid={(spend, pay) => setStage({ name: "receipt", quote: stage.quote, spend, pay })}
        onBack={() => setStage({ name: "scan" })}
      />
    );
  }
  const { quote, spend, pay } = stage;
  const paid = spend.status === "paid";
  return (
    <Card className="step">
      <StepTitle>
        {paid
          ? `Paid ${money(quote.fiatAmount, quote.fiatCurrency)} to ${quote.beneficiaryName ?? "the merchant"}`
          : spend.status === "refunded"
            ? "The payout failed, and the family got every share back"
            : "Gaian is still working on it"}
      </StepTitle>
      <SpendReceipt spend={spend} pay={pay} names={names} />
      <div className="step__actions">
        <Button tone="primary" onClick={() => onDone(true)}>
          Done
        </Button>
      </div>
    </Card>
  );
}
