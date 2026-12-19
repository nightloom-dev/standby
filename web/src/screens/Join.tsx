// `/join/:lineId`: a sibling joins a line with a cap in their own currency. The cap's USDC value
// and the Reflector price behind it update as they type; joining and the USDC allowance to the
// line are one passkey signature (line.md §3, `join`).
import type { Health } from "@standby/api";
import { ArrowRight, Fingerprint, UserPlus } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { capInUsdc, formatCap, formatPrice, formatUnits, formatUsdc, parseUnits } from "../amounts/index.ts";
import { type Line, PortError, type Submitted, usePorts, type Wallet } from "../ports.ts";
import { AddressLink, TxLink } from "../receipts/index.tsx";
import { Link, useRouter } from "../router/index.tsx";
import { Busy, Button, buttonClass, Card, Field, formatClock, formatDate, formatRelative, formatSpan, Select, Skeleton, StepTitle, useNow, useToast } from "../ui/index.ts";
import { ActionError, type Loaded, LoadError, useAction, useLoad } from "./load.tsx";
import { SignedInAs, useSession, WalletStep } from "./session.tsx";

/** Reflector's testnet FX tickers a cap can use (SPEC §2), and USD, which skips the oracle. */
const CURRENCIES = ["EUR", "GBP", "CAD", "CHF", "MXN", "ARS", "BRL", "THB", "USD"];
/** How long the USDC allowance lives: 30 days of 5 s ledgers, well inside the network's maximum TTL. */
const ALLOWANCE_LEDGERS = 518_400;
const LEDGER_MS = 5000;

function Frame({ lineId, children }: { lineId: number; children: ReactNode }) {
  return (
    <div className="screen">
      <header className="screen__title">
        <h1 className="display">
          Join line #{lineId}, <em>in your own currency.</em>
        </h1>
        <p className="lede">
          Set a cap in euros, pounds or dollars. The money stays in your wallet until a confirmed quake near home opens
          the line.
        </p>
      </header>
      {children}
    </div>
  );
}

function Preview({ currency, amount, now }: { currency: string; amount: bigint | null; now: number }) {
  const ports = usePorts();
  const [price] = useLoad(() => ports.fxPrice(currency), `fx-${currency}`);
  if (currency === "USD") return <p className="cap-preview">1 USD counts as 1 USDC: no oracle is asked.</p>;
  if (price.state === "loading") return <Skeleton width="16rem" height="2.75rem" />;
  if (price.state === "error" || price.data === null) {
    return <p className="cap-preview">Reflector has no price for {currency} right now.</p>;
  }
  const priceMs = price.data.timestamp * 1000;
  const usdc = amount === null ? null : capInUsdc({ currency, amount: amount.toString() }, price.data);
  return (
    <div className="cap-preview" aria-live="polite">
      <p className="cap-preview__figure num">≈ {usdc === null ? "—" : formatUsdc(usdc)} USDC</p>
      <p className="faint">
        at 1 {currency} = {formatPrice(price.data)} USD · Reflector price of {formatClock(priceMs, true)},{" "}
        {formatRelative(priceMs, now)}
      </p>
    </div>
  );
}

function JoinForm({ line, health, onJoined }: { line: Line; health: Loaded<Health>; onJoined: (done: Submitted, cap: string) => void }) {
  const ports = usePorts();
  const now = useNow(5000);
  const { busy, error, run } = useAction();
  const [currency, setCurrency] = useState("EUR");
  const [cap, setCap] = useState("");
  const [weight, setWeight] = useState("33");
  const [tried, setTried] = useState(false);
  const amount = parseUnits(cap, 2);
  const weightBps = /^\d{1,3}$/.test(weight) && Number(weight) >= 1 && Number(weight) <= 100 ? Number(weight) * 100 : null;
  const capError = amount === null || amount === 0n ? "An amount above zero, with at most two decimals." : null;

  const join = (event: FormEvent): void => {
    event.preventDefault();
    setTried(true);
    if (amount === null || amount === 0n || weightBps === null || health.state !== "ready") return;
    const capUnits = (amount * 100_000n).toString();
    run(async () => {
      // The allowance is the cap in USDC now; the contract converts the cap again at every spend.
      const price = currency === "USD" ? null : await ports.fxPrice(currency);
      const allowance = capInUsdc({ currency, amount: capUnits }, price);
      if (allowance === null) throw new PortError("UnknownCurrency", `No Reflector price for ${currency}`);
      const done = await ports.wallet.signAndSubmit({
        fn: "join",
        lineId: line.lineId,
        weightBps,
        cap: { currency, amount: capUnits },
        allowance,
        liveUntilLedger: health.data.latestLedger + ALLOWANCE_LEDGERS,
      });
      onJoined(done, formatCap({ currency, amount: capUnits }));
    });
  };

  return (
    <form className="form" onSubmit={join} noValidate>
      <div className="form__row">
        <Select label="Currency of your cap" value={currency} onChange={(event) => setCurrency(event.target.value)}>
          {CURRENCIES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </Select>
        <Field
          label="Cap"
          prefix={currency}
          inputMode="decimal"
          autoComplete="off"
          placeholder="120"
          value={cap}
          onChange={(event) => setCap(event.target.value.trim())}
          error={tried ? capError : null}
          hint="The most this line can ever take from you."
        />
      </div>
      <Preview currency={currency} amount={amount === null ? null : amount * 100_000n} now={now} />
      <Field
        label="Weight, from 1 to 100"
        inputMode="numeric"
        autoComplete="off"
        value={weight}
        onChange={(event) => setWeight(event.target.value.trim())}
        error={tried && weightBps === null ? "A whole number from 1 to 100." : null}
        hint="Your part of each payment next to the others': weights 40, 35 and 25 split it 40 : 35 : 25."
      />
      <p className="faint">
        Joining approves the line to draw USDC up to your cap, for {formatSpan(ALLOWANCE_LEDGERS * LEDGER_MS)} (until about{" "}
        {formatDate(now + ALLOWANCE_LEDGERS * LEDGER_MS)}). Nothing moves until mom pays during an open window.
      </p>
      {health.state === "error" ? <ActionError error={health.error} /> : null}
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button type="submit" tone="primary" busy={busy} disabled={health.state !== "ready"}>
          <Fingerprint size={16} aria-hidden="true" />
          Join with passkey
        </Button>
      </div>
    </form>
  );
}

function About({ line, names }: { line: Line; names: Record<string, string> }) {
  return (
    <Card className="step">
      <p className="label">The line</p>
      <p>
        For <AddressLink address={line.recipient} names={names} />
      </p>
      <p className="muted">
        Opens on M{formatUnits(line.rule.minMagX10, 1, { min: 1, max: 1 })} or stronger within {line.rule.radiusKm} km of her home, for{" "}
        {formatSpan(line.rule.openSecs * 1000)} each time. Limit {formatUsdc(line.limit)} USDC in all.
      </p>
    </Card>
  );
}

export function Join({ lineId, health }: { lineId: number; health: Loaded<Health> }) {
  const ports = usePorts();
  const toast = useToast();
  const { href } = useRouter();
  const { session, signIn, retry } = useSession();
  const [loaded, reload] = useLoad(() => Promise.all([ports.line(lineId), ports.names(lineId)]), `join-${lineId}`);
  const [joined, setJoined] = useState<{ done: Submitted; cap: string } | null>(null);

  if (loaded.state !== "ready" || session.state !== "ready") {
    const error = loaded.state === "error" ? loaded.error : session.state === "error" ? session.error : null;
    return (
      <Frame lineId={lineId}>
        {error === null ? (
          <Busy label="Loading the line">
            <Skeleton height="18rem" />
          </Busy>
        ) : (
          <LoadError error={error} onRetry={loaded.state === "error" ? reload : retry} />
        )}
      </Frame>
    );
  }
  const [line, names] = loaded.data;
  const wallet: Wallet | null = session.data;
  return (
    <Frame lineId={lineId}>
      <div className="duo">
        {wallet === null ? (
          <WalletStep passkeyName="Standby family" title="First, a passkey wallet" onWallet={signIn}>
            Your cap and allowance live in a passkey wallet: no seed phrase, and Standby sponsors the network fees.
          </WalletStep>
        ) : joined === null ? (
          <Card className="step">
            <span className="step__icon" aria-hidden="true">
              <UserPlus size={22} />
            </span>
            <StepTitle>Your cap</StepTitle>
            <JoinForm
              line={line}
              health={health}
              onJoined={(done, cap) => {
                setJoined({ done, cap });
                toast({ tone: "ok", title: `Joined line #${lineId}`, body: `Cap ${cap}.` });
              }}
            />
            <SignedInAs wallet={wallet} names={names} />
          </Card>
        ) : (
          <Card className="step">
            <StepTitle>You joined line #{lineId}</StepTitle>
            <p className="muted">
              Your cap is {joined.cap}. The join and the allowance went in one transaction:{" "}
              <TxLink hash={joined.done.txHash} label="Join transaction" />
            </p>
            <Link className={buttonClass("primary")} href={href({ name: "line", lineId })}>
              See line #{lineId}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </Card>
        )}
        <About line={line} names={names} />
      </div>
    </Frame>
  );
}
