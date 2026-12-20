// What the generated bindings (scripts/bindings) import, kept once here instead of in each of them.
import { Buffer } from "buffer";

// Browsers have no Node Buffer; the SDK's contract spec decoding needs one.
(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;

export { Buffer };
export { Client as ContractClient, Spec as ContractSpec } from "@stellar/stellar-sdk/contract";
export type {
  AssembledTransaction,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
