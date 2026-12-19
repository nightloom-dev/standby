import { RelayerClient, SmartAccountErrorCode, SubmissionError, WalletNotConnectedError, WalletProvenanceError, wrapError } from "smart-account-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toWalletError, WalletError } from "./errors.ts";

afterEach(() => vi.unstubAllGlobals());

/** What the kit's own relayer client reports for an /api/send answer, wrapped the way the kit wraps it. */
async function relayFailure(status: number, code: string): Promise<Error> {
  vi.stubGlobal("fetch", async () => Response.json({ error: { code, message: "for logs" } }, { status }));
  const result = await new RelayerClient("http://localhost/api/send").send("func", []);
  expect(result.success).toBe(false);
  return new SubmissionError(result.error ?? "");
}

describe("toWalletError", () => {
  it("reads the HTTP status of /api/send out of the kit's relayer message", async () => {
    expect(toWalletError(await relayFailure(403, "NOT_ALLOWED")).code).toBe("RELAY_REFUSED");
    expect(toWalletError(await relayFailure(403, "FORBIDDEN_ORIGIN")).code).toBe("RELAY_REFUSED");
    expect(toWalletError(await relayFailure(502, "UPSTREAM")).code).toBe("UPSTREAM");
    expect(toWalletError(await relayFailure(504, "UPSTREAM")).code).toBe("UPSTREAM");
    expect(toWalletError(await relayFailure(500, "INTERNAL")).code).toBe("FAILED");
    expect(toWalletError(await relayFailure(400, "BAD_REQUEST")).code).toBe("FAILED");
    // The deploy path wraps the same message once more.
    const deploy = wrapError(new Error((await relayFailure(403, "NOT_ALLOWED")).message), SmartAccountErrorCode.CREDENTIAL_DEPLOYMENT_FAILED);
    expect(toWalletError(deploy).code).toBe("RELAY_REFUSED");
    expect(toWalletError(new SubmissionError("Relayer request timed out")).code).toBe("UPSTREAM");
  });

  it("finds a closed passkey prompt anywhere in the cause chain", () => {
    const closed = new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
    expect(toWalletError(closed).code).toBe("CANCELLED");
    expect(toWalletError(wrapError(closed, SmartAccountErrorCode.TRANSACTION_SIGNING_FAILED)).code).toBe("CANCELLED");
    expect(toWalletError(new Error("outer", { cause: new Error("inner", { cause: closed }) })).code).toBe("CANCELLED");
  });

  it("maps a missing or unknown wallet to NO_WALLET", () => {
    expect(toWalletError(new WalletNotConnectedError("submit a transaction")).code).toBe("NO_WALLET");
    expect(toWalletError(new WalletProvenanceError("CABC", "No immutable birth claim matches this address.")).code).toBe("NO_WALLET");
    const undeployed = new Error("Smart account contract not found on-chain for credential abc. The wallet may not have been deployed yet.");
    expect(toWalletError(undeployed).code).toBe("NO_WALLET");
  });

  it("keeps the message and the cause of anything else, and passes a WalletError through", () => {
    const cause = new Error("Transaction failed on-chain");
    const error = toWalletError(cause);
    expect(error).toBeInstanceOf(WalletError);
    expect(error).toMatchObject({ code: "FAILED", message: "Transaction failed on-chain", cause });
    expect(toWalletError("plain text")).toMatchObject({ code: "FAILED", message: "plain text" });
    expect(toWalletError(error)).toBe(error);
    const loop = new Error("loop");
    loop.cause = loop;
    expect(toWalletError(loop).code).toBe("FAILED");
  });
});
