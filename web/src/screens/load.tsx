// How a screen reads a port: loading, ready or failed, with a way to ask again; and the one
// place that turns a failure's code into words.
import { CloudOff, TriangleExclamationPoint } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PortError, type PortErrorCode } from "../ports.ts";
import { Button, EmptyState } from "../ui/index.ts";

export type Loaded<T> =
  | { state: "loading" }
  /** `at`: when `data` arrived. `refreshing`: the same question is being asked again. */
  | { state: "ready"; data: T; at: number; refreshing: boolean }
  | { state: "error"; error: PortError };

/**
 * Runs `load` now and again whenever `key` changes or `reload` is called.
 * A reload keeps the last answer on screen; a new key starts from "loading".
 */
export function useLoad<T>(load: () => Promise<T>, key: string): [Loaded<T>, () => void] {
  const [result, setResult] = useState<Loaded<T>>({ state: "loading" });
  const [turn, setTurn] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  const shownKey = useRef<string | null>(null);

  // `turn` is a dependency only so that `reload` runs the effect again.
  useEffect(() => {
    let current = true;
    const sameQuestion = shownKey.current === key;
    setResult((previous) =>
      sameQuestion && previous.state === "ready" ? { ...previous, refreshing: true } : { state: "loading" },
    );
    // Inside a promise chain, so a port that throws at once is a rejection too.
    Promise.resolve()
      .then(() => latest.current())
      .then(
        (data) => {
          if (!current) return;
          shownKey.current = key;
          setResult({ state: "ready", data, at: Date.now(), refreshing: false });
        },
        (cause: unknown) => {
          if (!current) return;
          setResult({ state: "error", error: asPortError(cause) });
        },
      );
    return () => {
      current = false;
    };
  }, [key, turn]);

  return [result, useCallback(() => setTurn((count) => count + 1), [])];
}

/** One action at a time, such as a signature: busy while it runs, its PortError if it fails. */
export function useAction(): { busy: boolean; error: PortError | null; run: (action: () => Promise<void>) => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PortError | null>(null);
  const run = useCallback((action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    Promise.resolve()
      .then(action)
      .catch((cause: unknown) => setError(asPortError(cause)))
      .finally(() => setBusy(false));
  }, []);
  return { busy, error, run };
}

const TEXT: Partial<Record<PortErrorCode, { title: string; body: string }>> = {
  NETWORK: {
    title: "The server is out of reach",
    body: "The request never got an answer. Check the connection and try again.",
  },
  UPSTREAM: {
    title: "A service upstream did not answer",
    body: "The earthquake feeds, Gaian or the Stellar testnet timed out. This usually passes within a minute.",
  },
  NOT_FOUND: {
    title: "The server does not know this",
    body: "No such route, quote or order. A quote lives for two minutes: get a new one.",
  },
  NotFound: {
    title: "No such line on testnet",
    body: "The line contract has no line with this id. Line ids count from 1.",
  },
  UNAVAILABLE: {
    title: "Not wired into this build yet",
    body: "This needs the contract bindings, the passkey wallet or the prover, which are not in the app yet. Nothing is shown rather than something made up.",
  },
  CANCELLED: { title: "The passkey prompt was closed", body: "Nothing was signed. Try again when you are ready." },
  NO_WALLET: {
    title: "No wallet on this device",
    body: "This browser has no passkey wallet for Standby yet. Create one, or use the device that made yours.",
  },
  RELAY_REFUSED: {
    title: "The relay refused this transaction",
    body: "Only calls to the line contract and wallet deploys are sponsored, and only from this site.",
  },
  QR_INVALID: { title: "That QR is not a merchant code", body: "Scan the merchant's QR Ph code again, or paste its text." },
  USER_NOT_ELIGIBLE: { title: "Gaian cannot pay this out", body: "The payout account is not cleared for this market yet." },
  LineClosed: { title: "The line is closed", body: "It opens again when a confirmed quake near home is proven." },
  OverLimit: { title: "More than the line has left", body: "Try a smaller amount: the line's limit counts every payment so far." },
  InsufficientLine: {
    title: "The family cannot cover this amount",
    body: "Together the payers' caps, balances and allowances fall short. Try a smaller amount.",
  },
  StaleRate: { title: "An exchange rate is out of date", body: "Reflector has not updated a payer's currency for 15 minutes. Try again shortly." },
  UnknownCurrency: { title: "Reflector does not list this currency", body: "Pick another currency for the cap." },
  NoHome: { title: "The line has no home yet", body: "Link the home on mom's phone first." },
  NotConfirmed: { title: "The quake is not confirmed yet", body: "Both feeds must agree on-chain before the line can open." },
  BelowMagnitude: { title: "The quake is weaker than the rule", body: "This line opens on stronger events only." },
  BeforeSince: { title: "The quake is older than the line counts", body: "The rule counts events from a later date." },
  TooOld: { title: "The quake is too old", body: "A line opens only on events of the last seven days." },
  BadProof: { title: "The proof did not verify", body: "The contract refused it. Nothing was opened." },
  OUT_OF_ZONE: { title: "Home is outside the radius", body: "The quake is too far from home, so nothing was proved or sent." },
  COMMITMENT_MISMATCH: {
    title: "This phone's home is not the line's home",
    body: "Link this phone's home to the line, then try again.",
  },
  PROVER_FAILED: { title: "The proof could not be made", body: "The prover stopped on this device. Try again." },
  SPEND_MISMATCH: {
    title: "The server could not match the spend to this order",
    body: "The server signed nothing, so nothing reached the merchant. A spend transaction that failed moved no money. One that went through stays held: it is refunded once Gaian closes the order and Gaian's transaction has expired, but if that transaction fails our checks, a person reviews it with Gaian. The family line shows which.",
  },
  XDR_MISMATCH: {
    title: "Gaian's payment did not check out",
    body: "The server signed nothing, so nothing reached the merchant. The family's shares stay held. If Gaian's transaction only expired, they are refunded once Gaian closes the order; if it failed our checks, a person reviews it with Gaian. The family line shows which.",
  },
  ORDER_CLOSED: {
    title: "Gaian's order is no longer open",
    body: "The server signed nothing, so nothing reached the merchant. The family's shares stay held: once Gaian has closed the order and its transaction has expired, they are refunded. The family line shows the outcome. Wait for it before paying this merchant again.",
  },
  SPEND_LOST: {
    title: "The spend never reached the chain",
    body: "Your passkey's signature for it has expired, so nothing moved and nothing can move for this order. Get a new quote to pay.",
  },
  CONFLICT: { title: "Gaian has this order already", body: "Get a new quote and try again." },
};

const FALLBACK = {
  title: "That did not work",
  body: "The answer was not what this screen expects. Nothing is shown rather than something wrong.",
};

/** Any failure as a PortError: a port's own, or anything else as INTERNAL. */
function asPortError(cause: unknown): PortError {
  return cause instanceof PortError ? cause : new PortError("INTERNAL", cause instanceof Error ? cause.message : String(cause));
}

/** A failed action, in a line: what happened, what to do, and its code. */
export function ActionError({ error }: { error: PortError }) {
  const { title, body } = TEXT[error.code] ?? FALLBACK;
  return (
    <div className="notice" role="alert">
      <TriangleExclamationPoint size={16} aria-hidden="true" />
      <p>
        <strong>{title}.</strong> {body} <span className="mono faint">({error.code})</span>
      </p>
    </div>
  );
}

/** A failed load, in words picked by the error's code, with a way to try again. */
export function LoadError({ error, onRetry }: { error: PortError; onRetry: () => void }) {
  const { title, body } = TEXT[error.code] ?? FALLBACK;
  return (
    <div role="alert">
      <EmptyState icon={<CloudOff size={20} />} title={title} action={<Button onClick={onRetry}>Try again</Button>}>
        {body} <span className="mono faint">({error.code})</span>
      </EmptyState>
    </div>
  );
}
