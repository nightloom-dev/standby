// Value formats of server-api.md §1, used by the route schemas. Not exported from the package.
import { z } from "zod";

/** On-chain amount (`i128`, stroops) as a decimal string: "1085000000". No amount of this API is negative. */
export const stroopsSchema = z.string().regex(/^\d+$/);

/** Decimal value from Gaian as a string, with the digits Gaian sent: "56.25". */
export const decimalSchema = z.string().regex(/^\d+(\.\d+)?$/);

/** Transaction hash: 64 lower-case hex characters. */
export const txHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** Unix milliseconds. */
export const timeMsSchema = z.number().int().nonnegative();

/** `lineId` or `spendId`: a `u32` that counts from 1 (line.md §1). */
export const idSchema = z.uint32().min(1);
