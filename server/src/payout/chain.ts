// The chain port: every read and write of the `line` contract that the pay flow needs
// (docs/architecture/contracts/line.md). The contracts and their bindings (packages/chain) are not
// on testnet yet, so the router wires `chainNotDeployed`; the bindings implement this type later.
//
// Units: every amount is stroops (7 decimals) as a bigint. Ids are the contract's u32 ids. Addresses
// and contract ids are strkeys (G…, C…). Transaction hashes are 64 lower-case hex characters.
// Errors: a contract error that the flow handles is part of the result. Everything else (RPC down,
// timeout, an answer that does not decode) rejects, and the route answers UPSTREAM.
import { PayoutError } from "./errors.ts";

/** The contract's `Share` (line.md §2). */
export type ChainShare = { payer: string; amount: bigint; fair: bigint };

/** The contract's `SpendStatus`. */
export type SpendStatus = "Pending" | "Paid" | "Refunded";

/** The contract errors `preview` can return (line.md §3). */
export type PreviewError = "NotFound" | "LineClosed" | "OverLimit" | "UnknownCurrency" | "StaleRate" | "InsufficientLine";

/** A `spent` event (line.md §7). `contractId` is the contract that emitted it: the caller checks it. */
export type SpentEvent = { contractId: string; spendId: number; orderRef: string; shares: ChainShare[] };

/** A token `transfer` event. `contractId` is the token contract that emitted it: the caller checks it. */
export type TransferEvent = { contractId: string; from: string; to: string; amount: bigint };

export type TransactionEvents = {
  /** RPC `getTransaction` status. The event lists are empty unless it is SUCCESS. */
  status: "SUCCESS" | "FAILED" | "NOT_FOUND";
  /** Every `spent` event of the transaction, whatever contract emitted it. */
  spent: SpentEvent[];
  /** Every `transfer` event of the transaction, whatever contract emitted it. */
  transfers: TransferEvent[];
};

export type ChainPort = {
  /** Simulates `line.preview(line_id, amount)`: the shares, in join order, or the contract error. Moves nothing. */
  preview(lineId: number, amount: bigint): Promise<{ ok: true; shares: ChainShare[] } | { ok: false; error: PreviewError }>;

  /** RPC `getTransaction(txHash)` with its `spent` and `transfer` events decoded. */
  transactionEvents(txHash: string): Promise<TransactionEvents>;

  /**
   * The spend whose `spent` event from the `line` contract carries this `order_ref`
   * (filter `[spent, *]`, line.md §7); the lowest `spend_id` if several; null if none.
   */
  spendByOrderRef(orderRef: string): Promise<number | null>;

  /** `line.spend_of(spend_id).status`; null when the contract answers `NotFound`. */
  spendStatus(spendId: number): Promise<SpendStatus | null>;

  /**
   * Submits `line.settle(spend_id, paid)` and resolves once it is in a ledger. `paid = false` sends
   * each share back to its payer. The settlement key signs the authorization entry only: the
   * transaction's source must be another account (a watcher), because a transaction sourced from
   * the settlement account moves its sequence number and kills Gaian's XDR of an open order
   * (server-api.md, open question 5).
   */
  settle(spendId: number, paid: boolean): Promise<{ ok: true; txHash: string } | { ok: false; error: "NotFound" | "AlreadySettled" }>;

  /** Hash of the transaction that emitted `settled` for this spend; null if the RPC no longer serves the event. */
  settleTxHash(spendId: number): Promise<string | null>;
};

const notDeployed = async (): Promise<never> => {
  throw new PayoutError("INTERNAL", "The line contract and its bindings are not wired yet: no chain call is possible");
};

/** The port before the first deploy: every call fails, so a pay route answers 500 INTERNAL and invents nothing. */
export const chainNotDeployed: ChainPort = {
  preview: notDeployed,
  transactionEvents: notDeployed,
  spendByOrderRef: notDeployed,
  spendStatus: notDeployed,
  settle: notDeployed,
  settleTxHash: notDeployed,
};
