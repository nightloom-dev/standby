// POST /api/demo/family (ADR-0007): seed a 7-day replay line with three demo payers for a judge's
// passkey wallet, idempotent per recipient.
import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
// Relative path, not the package name: see server/src/index.ts.
import { demoFamilyRequestSchema, type DemoFamilyResponse, type ErrorCode, errorStatus } from "../../../packages/api/src/index.ts";

export type DemoChain = {
  /** Existing line ids whose recipient is `recipient`, oldest first. */
  linesOf(recipient: string): Promise<number[]>;
  /** Number of payers currently joined to `lineId`. */
  payerCount(lineId: number): Promise<number>;
  /** Creates a 7-day replay line for `recipient` owned by the first demo payer. */
  createReplayLine(recipient: string, nowMs: number): Promise<number>;
  /** Joins the three demo payers (EUR, CAD, GBP) to `lineId`. */
  joinDemoPayers(lineId: number): Promise<void>;
};

export type DemoDeps = {
  chain: DemoChain | null;
  now: () => number;
};

function fail(code: ErrorCode, message: string): Response {
  return Response.json({ error: { code, message } }, { status: errorStatus[code] });
}

export function createDemo(deps: DemoDeps): (body: unknown) => Promise<Response> {
  return async (body) => {
    const parsed = demoFamilyRequestSchema.safeParse(body);
    if (!parsed.success) return fail("BAD_REQUEST", z.prettifyError(parsed.error));
    const { recipient } = parsed.data;
    if (!StrKey.isValidContract(recipient)) return fail("BAD_REQUEST", "recipient is not a valid contract address");
    if (!deps.chain) return fail("INTERNAL", "Demo family is not configured on this server");
    try {
      const existing = await deps.chain.linesOf(recipient);
      const last = existing.at(-1);
      if (last !== undefined) {
        if ((await deps.chain.payerCount(last)) > 0) {
          const answer: DemoFamilyResponse = { lineId: last, reused: true };
          return Response.json(answer);
        }
        await deps.chain.joinDemoPayers(last);
        const answer: DemoFamilyResponse = { lineId: last, reused: false };
        return Response.json(answer);
      }
      const lineId = await deps.chain.createReplayLine(recipient, deps.now());
      await deps.chain.joinDemoPayers(lineId);
      const answer: DemoFamilyResponse = { lineId, reused: false };
      return Response.json(answer);
    } catch (cause) {
      return fail("UPSTREAM", cause instanceof Error ? cause.message : String(cause));
    }
  };
}
