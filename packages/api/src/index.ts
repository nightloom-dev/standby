// HTTP API between web and server: zod schemas and the types inferred from them.
import { z } from "zod";

export const healthResponseSchema = z.object({
  network: z.literal("testnet"),
  latestLedger: z.number().int().positive(),
  contracts: z.object({
    line: z.string().nullable(),
    quakeRegistry: z.string().nullable(),
  }),
  // USDC held by the settlement account, as a decimal string.
  settlementUsdc: z.string().nullable(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
