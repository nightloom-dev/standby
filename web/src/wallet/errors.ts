// Wallet failures the UI can tell apart. The UI picks its text by `code`.
import { SmartAccountErrorCode } from "smart-account-kit";

export type WalletErrorCode =
  /** The user closed the passkey prompt. */
  | "CANCELLED"
  /** No wallet is known in this browser, or the wallet is not connected. */
  | "NO_WALLET"
  /** /api/send answered 403: the call is off the allow-list or the origin is wrong. */
  | "RELAY_REFUSED"
  /** /api/send answered 502 or later, or timed out: Channels or the network failed. */
  | "UPSTREAM"
  /** Anything else. `message` says what. */
  | "FAILED";

export class WalletError extends Error {
  readonly code: WalletErrorCode;

  constructor(code: WalletErrorCode, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "WalletError";
    this.code = code;
  }
}

const NO_WALLET_CODES: ReadonlySet<unknown> = new Set([
  SmartAccountErrorCode.WALLET_NOT_CONNECTED,
  SmartAccountErrorCode.WALLET_NOT_FOUND,
  SmartAccountErrorCode.WALLET_PROVENANCE_UNVERIFIED,
  SmartAccountErrorCode.CREDENTIAL_NOT_FOUND,
]);

// The kit keeps only the message of a relayer failure. For our error body
// `{ error: { code, message } }` its relayer client writes this text with the HTTP status.
const RELAY_STATUS = /Relayer request failed with status (\d{3})/;

/** Every error of a `cause` chain, outermost first. */
function causes(error: unknown): (Error & { code?: unknown })[] {
  const chain: Error[] = [];
  for (let next = error; next instanceof Error && !chain.includes(next); next = next.cause) chain.push(next);
  return chain;
}

function codeOf(chain: (Error & { code?: unknown })[]): WalletErrorCode {
  // WebAuthn reports a closed or timed-out prompt as NotAllowedError.
  if (chain.some(({ name }) => name === "NotAllowedError" || name === "AbortError")) return "CANCELLED";
  if (chain.some(({ code, message }) => NO_WALLET_CODES.has(code) || message.includes("not found on-chain"))) {
    return "NO_WALLET";
  }
  for (const { message } of chain) {
    const status = Number(RELAY_STATUS.exec(message)?.[1]);
    if (status === 403) return "RELAY_REFUSED";
    if (status >= 502 || message === "Relayer request timed out") return "UPSTREAM";
  }
  return "FAILED";
}

/** Turns whatever the kit threw or returned as `error` into a WalletError. */
export function toWalletError(error: unknown): WalletError {
  if (error instanceof WalletError) return error;
  const chain = causes(error);
  return new WalletError(codeOf(chain), chain[0]?.message ?? String(error), error);
}
