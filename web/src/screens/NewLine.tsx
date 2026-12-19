// `/family/new`: one sibling opens a line for a parent's wallet and sets the rule; the others
// join with the link it gives. `?recipient=` comes from mom's "no line yet" link.
import { ArrowRight, Copy, Fingerprint, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { parseUnits } from "../amounts/index.ts";
import { PortError, type Rule, usePorts } from "../ports.ts";
import { TxLink } from "../receipts/index.tsx";
import { Link, useRouter } from "../router/index.tsx";
import { Busy, Button, buttonClass, Card, Checkbox, Field, Skeleton, StepTitle, useToast } from "../ui/index.ts";
import { ActionError, LoadError, useAction } from "./load.tsx";
import { SignedInAs, useSession, WalletStep } from "./session.tsx";

const DAY_S = 86_400;
/** AC-05: a line counts events of the last seven days at most. */
const MAX_AGE_S = 7 * DAY_S;
const ADDRESS = /^[CG][A-Z2-7]{55}$/;

type Created = { txHash: string; lineId: number };

/** A whole number in a range, or null. */
const whole = (text: string, min: number, max: number): number | null =>
  /^\d{1,6}$/.test(text) && Number(text) >= min && Number(text) <= max ? Number(text) : null;

function CreateForm({ onCreated }: { onCreated: (created: Created) => void }) {
  const ports = usePorts();
  const { query } = useRouter();
  const { busy, error, run } = useAction();
  const [recipient, setRecipient] = useState(query.get("recipient") ?? "");
  const [limit, setLimit] = useState("300");
  const [magnitude, setMagnitude] = useState("4.5");
  const [radius, setRadius] = useState("100");
  const [hours, setHours] = useState("48");
  const [replay, setReplay] = useState(false);
  const [tried, setTried] = useState(false);

  const limitUnits = parseUnits(limit, 2);
  const magX10 = /^\d(\.\d)?$/.test(magnitude) && Number(magnitude) >= 4.5 ? Math.round(Number(magnitude) * 10) : null;
  const radiusKm = whole(radius, 1, 500);
  const openHours = whole(hours, 1, 168);
  const errors = {
    recipient: ADDRESS.test(recipient) ? null : "A Stellar address: C… for a passkey wallet, or G…, 56 characters.",
    limit: limitUnits === null || limitUnits === 0n ? "An amount above zero, with at most two decimals." : null,
    magnitude: magX10 === null ? "From 4.5 up, one decimal: the feeds list M4.5 and stronger." : null,
    radius: radiusKm === null ? "Whole kilometres, 1 to 500." : null,
    hours: openHours === null ? "Whole hours, 1 to 168." : null,
  };

  const create = (event: FormEvent): void => {
    event.preventDefault();
    setTried(true);
    if (limitUnits === null || magX10 === null || radiusKm === null || openHours === null || errors.recipient !== null) return;
    const nowMs = Date.now();
    const rule: Rule = {
      minMagX10: magX10,
      radiusKm,
      openSecs: openHours * 3600,
      // A replay line counts real events of the past week (SPEC §3.3).
      sinceMs: replay ? nowMs - MAX_AGE_S * 1000 : nowMs,
      maxAgeSecs: MAX_AGE_S,
    };
    run(async () => {
      const done = await ports.wallet.signAndSubmit({ fn: "create_line", recipient, rule, limit: (limitUnits * 100_000n).toString() });
      // Without the id create_line returns there is no join link to send.
      if (done.id === null) throw new PortError("BAD_RESPONSE", `create_line in ${done.txHash} returned no line id`);
      onCreated({ txHash: done.txHash, lineId: done.id });
    });
  };
  const shown = (message: string | null) => (tried ? message : null);

  return (
    <form className="form" onSubmit={create} noValidate>
      <Field
        label="Parent's wallet address"
        autoComplete="off"
        spellCheck={false}
        placeholder="C…"
        value={recipient}
        onChange={(event) => setRecipient(event.target.value.trim())}
        error={shown(errors.recipient)}
        hint="Mom's phone shows it, with a link to this page, until a line exists for her."
      />
      <Field
        label="Limit"
        prefix="USDC"
        inputMode="decimal"
        autoComplete="off"
        value={limit}
        onChange={(event) => setLimit(event.target.value.trim())}
        error={shown(errors.limit)}
        hint="The most the line can ever pay, over every event."
      />
      <div className="form__row">
        <Field label="Opens on magnitude" prefix="M" inputMode="decimal" autoComplete="off" value={magnitude} onChange={(event) => setMagnitude(event.target.value.trim())} error={shown(errors.magnitude)} hint="M4.5 or stronger, one decimal." />
        <Field label="Within" prefix="km" inputMode="numeric" autoComplete="off" value={radius} onChange={(event) => setRadius(event.target.value.trim())} error={shown(errors.radius)} hint="Kilometres from her home, 1 to 500." />
        <Field label="Stays open" prefix="h" inputMode="numeric" autoComplete="off" value={hours} onChange={(event) => setHours(event.target.value.trim())} error={shown(errors.hours)} hint="Hours per event, 1 to 168." />
      </div>
      <Checkbox
        label="Replay: also count real quakes of the past 7 days. Every unlock on such an event is labelled REPLAY."
        checked={replay}
        onChange={(event) => setReplay(event.target.checked)}
      />
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button type="submit" tone="primary" busy={busy}>
          <Fingerprint size={16} aria-hidden="true" />
          Create the line with passkey
        </Button>
      </div>
    </form>
  );
}

function CreatedCard({ done }: { done: Created }) {
  const { href } = useRouter();
  const toast = useToast();
  const { lineId } = done;
  const link = new URL(href({ name: "join", lineId }), window.location.origin).href;
  const copy = (): void => {
    navigator.clipboard.writeText(link).then(
      () => toast({ tone: "ok", title: "Join link copied" }),
      () => toast({ tone: "warn", title: "Copying is blocked here", body: "Select the link and copy it by hand." }),
    );
  };
  return (
    <Card className="step">
      <StepTitle>Line #{lineId} is on testnet</StepTitle>
      <p className="muted">
        Created in <TxLink hash={done.txHash} label="Create transaction" />. Send the family this link: each of them
        joins with a cap in their own currency, and you join too.
      </p>
      <div className="copy-link">
        <span className="mono">{link}</span>
        <Button small onClick={copy}>
          <Copy size={14} aria-hidden="true" />
          Copy link
        </Button>
      </div>
      <div className="step__actions">
        <Link className={buttonClass("primary")} href={href({ name: "join", lineId })}>
          Join it yourself
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
        <Link className={buttonClass("ghost")} href={href({ name: "line", lineId })}>
          See line #{lineId}
        </Link>
      </div>
    </Card>
  );
}

export function NewLine() {
  const { session, signIn, retry } = useSession();
  const [done, setDone] = useState<Created | null>(null);
  let body;
  if (session.state === "loading") {
    body = (
      <Busy label="Loading your wallet">
        <Skeleton height="18rem" />
      </Busy>
    );
  }
  else if (session.state === "error") body = <LoadError error={session.error} onRetry={retry} />;
  else if (session.data === null) {
    body = (
      <WalletStep passkeyName="Standby family" title="First, a passkey wallet" onWallet={signIn}>
        The line's owner signs with a passkey wallet: no seed phrase, and Standby sponsors the network fees.
      </WalletStep>
    );
  } else if (done === null) {
    body = (
      <Card className="step">
        <span className="step__icon" aria-hidden="true">
          <Plus size={22} />
        </span>
        <StepTitle>The rule</StepTitle>
        <CreateForm onCreated={setDone} />
        <SignedInAs wallet={session.data} />
      </Card>
    );
  } else body = <CreatedCard done={done} />;

  return (
    <div className="screen">
      <header className="screen__title">
        <h1 className="display">
          A new line, <em>before it is needed.</em>
        </h1>
        <p className="lede">
          Open a standing credit line for a parent&rsquo;s wallet and set the rule. Nothing is paid in: each sibling
          only approves the line up to their own cap.
        </p>
      </header>
      <div className="narrow">{body}</div>
    </div>
  );
}
