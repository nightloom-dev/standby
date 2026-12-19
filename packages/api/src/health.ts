// GET /api/health.
import { z } from "zod";
import { stroopsSchema } from "./conventions.ts";

export const healthSchema = z.object({
  network: z.literal("testnet"),
  // From Stellar RPC `getLatestLedger`.
  latestLedger: z.number().int().positive(),
  // Contract ids of deployments/testnet.json; null until the first deploy writes that file.
  line: z.string().nullable(),
  quakeRegistry: z.string().nullable(),
  // `usdc.balance(settlement)` in stroops (AC-13); null until the server can read it.
  settlementUsdc: stroopsSchema.nullable(),
});
export type Health = z.infer<typeof healthSchema>;
