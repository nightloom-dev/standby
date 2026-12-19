// Who signs on this device: the passkey wallet of this browser, restored without a prompt, or a
// card that creates one or connects an existing passkey. Mom, Join and NewLine all start here.
import { Copy, Fingerprint, KeyRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { PortError, usePorts, type Wallet } from "../ports.ts";
import { AddressLink } from "../receipts/index.tsx";
import { Button, Card, StepTitle, type Toast, useToast } from "../ui/index.ts";
import { ActionError, type Loaded, useAction, useLoad } from "./load.tsx";

/** This browser's wallet: null when there is none yet. */
export function useSession(): { session: Loaded<Wallet | null>; signIn: (wallet: Wallet) => void; retry: () => void } {
  const ports = usePorts();
  const [restored, retry] = useLoad(
    () =>
      ports.wallet.connect().catch((cause: unknown) => {
        if (cause instanceof PortError && cause.code === "NO_WALLET") return null;
        throw cause;
      }),
    "session",
  );
  const [signedIn, signIn] = useState<Wallet | null>(null);
  const session: Loaded<Wallet | null> =
    signedIn === null ? restored : { state: "ready", data: signedIn, at: 0, refreshing: false };
  return { session, signIn, retry };
}

/** The card that gets a wallet: create one with a new passkey, or connect one this device knows. */
export function WalletStep({
  passkeyName,
  title,
  children,
  onWallet,
}: {
  /** The name the passkey is saved under on the device. */
  passkeyName: string;
  title: string;
  children: ReactNode;
  onWallet: (wallet: Wallet) => void;
}) {
  const ports = usePorts();
  const { busy, error, run } = useAction();
  const [doing, setDoing] = useState<"create" | "connect" | null>(null);
  const act = (kind: "create" | "connect") => {
    setDoing(kind);
    run(async () =>
      onWallet(await (kind === "create" ? ports.wallet.create(passkeyName) : ports.wallet.connect({ prompt: true }))),
    );
  };
  return (
    <Card className="step">
      <span className="step__icon" aria-hidden="true">
        <Fingerprint size={22} />
      </span>
      <StepTitle>{title}</StepTitle>
      <p className="muted">{children}</p>
      {error === null ? null : <ActionError error={error} />}
      <div className="step__actions">
        <Button tone="primary" busy={busy && doing === "create"} disabled={busy} onClick={() => act("create")}>
          <Fingerprint size={16} aria-hidden="true" />
          Create wallet
        </Button>
        <Button tone="ghost" busy={busy && doing === "connect"} disabled={busy} onClick={() => act("connect")}>
          <KeyRound size={16} aria-hidden="true" />
          Use a passkey I already have
        </Button>
      </div>
    </Card>
  );
}

/** One line that says which wallet signs here. */
export function SignedInAs({ wallet, names }: { wallet: Wallet; names?: Record<string, string> }) {
  return (
    <p className="signed-in">
      <span className="faint">Signing as</span> <AddressLink address={wallet.address} names={names} />
    </p>
  );
}

/** A link to send the family, with a button that copies it and says so in `copied`. */
export function CopyLink({ link, copied }: { link: string; copied: Toast }) {
  const toast = useToast();
  const copy = (): void => {
    navigator.clipboard.writeText(link).then(
      () => toast(copied),
      () => toast({ tone: "warn", title: "Copying is blocked here", body: "Select the link and copy it by hand." }),
    );
  };
  return (
    <div className="copy-link">
      <span className="mono">{link}</span>
      <Button small onClick={copy}>
        <Copy size={14} aria-hidden="true" />
        Copy link
      </Button>
    </div>
  );
}
