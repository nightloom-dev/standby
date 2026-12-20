// The payment's way to the chain: Stellar RPC `sendTransaction`, then `getTransaction` until the
// transaction is in a ledger. Straight to STELLAR_RPC_URL, never through the /api/rpc allow-list.
import { xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import type { RpcSend } from "../rpc-proxy/index.ts";

export type PaymentRpc = {
  /** RPC `getTransaction`: where the transaction with this hash stands. */
  status(hash: string): Promise<"SUCCESS" | "FAILED" | "NOT_FOUND">;
  /**
   * Sends a signed envelope and waits until it is in a ledger. Rejects when the RPC refuses it,
   * is busy, or the transaction is in no ledger after the wait; a repeat with the same envelope is safe.
   */
  submit(signedEnvelope: string, hash: string): Promise<"SUCCESS" | "FAILED">;
};

// A ledger closes about every 5 s; the route has to answer soon after (server-api.md §1).
const POLL_MS = 1_000;
const POLL_TRIES = 8;

const sentSchema = z.object({
  result: z.object({
    status: z.enum(["PENDING", "DUPLICATE", "TRY_AGAIN_LATER", "ERROR"]),
    errorResultXdr: z.string().optional(),
  }),
});
const foundSchema = z.object({ result: z.object({ status: z.enum(["SUCCESS", "FAILED", "NOT_FOUND"]) }) });

/** The network's reason for refusing a transaction, for example "txBadSeq" or "txTooLate". */
function resultCode(errorResultXdr: string | undefined): string {
  try {
    return xdr.TransactionResult.fromXdr(errorResultXdr ?? "", "base64").result.type;
  } catch {
    return "no result code";
  }
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `rpc` must give up by itself: `createRpcSend` stops each call after 8 s. */
export function createPaymentRpc(rpc: RpcSend, sleep: (ms: number) => Promise<void> = wait): PaymentRpc {
  async function call<T>(schema: z.ZodType<{ result: T }>, method: string, params: unknown): Promise<T> {
    const reply = schema.safeParse(await rpc({ jsonrpc: "2.0", id: 1, method, params }));
    if (!reply.success) throw new Error(`Stellar RPC ${method} gave no usable result`);
    return reply.data.result;
  }
  const status: PaymentRpc["status"] = async (hash) => (await call(foundSchema, "getTransaction", { hash })).status;

  return {
    status,
    async submit(signedEnvelope, hash) {
      const sent = await call(sentSchema, "sendTransaction", { transaction: signedEnvelope });
      if (sent.status === "TRY_AGAIN_LATER") throw new Error("Stellar RPC is busy; repeat the request");
      if (sent.status === "ERROR") {
        // A parallel request may have landed this very transaction a moment ago: its sequence
        // number is then used up, and that is a success, not a failure.
        if ((await status(hash)) === "SUCCESS") return "SUCCESS";
        throw new Error(`the network refused the payment (${resultCode(sent.errorResultXdr)})`);
      }
      for (let tries = 0; tries < POLL_TRIES; tries++) {
        await sleep(POLL_MS);
        const found = await status(hash);
        if (found !== "NOT_FOUND") return found;
      }
      throw new Error(`the payment is in no ledger after ${(POLL_TRIES * POLL_MS) / 1000} s; repeat the request`);
    },
  };
}
