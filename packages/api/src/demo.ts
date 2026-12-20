// POST /api/demo/family: seed a replay line with three demo payers for a judge's passkey wallet (ADR-0007).
import { z } from "zod";
import { idSchema } from "./conventions.ts";

/** A passkey smart-account address (`C…`, 56 base32 characters). */
export const demoFamilyRequestSchema = z.object({
  recipient: z.string().regex(/^C[A-Z2-7]{55}$/),
});
export type DemoFamilyRequest = z.infer<typeof demoFamilyRequestSchema>;

export const demoFamilyResponseSchema = z.object({
  lineId: idSchema,
  /** True when the recipient already had a funded line and nothing new was created. */
  reused: z.boolean(),
});
export type DemoFamilyResponse = z.infer<typeof demoFamilyResponseSchema>;
