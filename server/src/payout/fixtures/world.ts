// Test-only. A made-up deployment whose keys are generated at run time, the order Gaian would
// answer for it, and fakes of the three ports. Nothing here touches the network.
import {
  Account,
  Asset,
  hash,
  Keypair,
  Memo,
  MuxedAccount,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  type Transaction,
  type xdr,
} from "@stellar/stellar-sdk";
import { expect, vi } from "vitest";
import type { Order } from "../../gaian/index.ts";
import type { ChainPort, TransactionEvents } from "../chain.ts";
import type { GaianPort, PayoutDeps } from "../deps.ts";
import { createSettlementSigner } from "../settlement.ts";
import type { PaymentRpc } from "../submit.ts";

/** The clock of every test: 2026-12-19 14:06:40 UTC. */
export const NOW_MS = 1_797_689_200_000;
export const NOW_S = NOW_MS / 1000;

export const ORDER_ID = "ord_1";
export const MEMO = "ord1memo";
export const AMOUNT = "9.8765432";
export const STROOPS = 98_765_432n;
export const SPEND_TX = "5e".repeat(32);
export const SETTLE_TX = "7a".repeat(32);

type BuilderOptions = NonNullable<ConstructorParameters<typeof TransactionBuilder>[1]>;

const contractId = (name: string): string => StrKey.encodeContract(hash(new TextEncoder().encode(name)));

export function makeWorld() {
  const settlement = Keypair.random();
  const issuer = Keypair.random();
  const deposit = Keypair.random().publicKey();
  const payers = [Keypair.random().publicKey(), Keypair.random().publicKey(), Keypair.random().publicKey()] as const;
  const usdc = new Asset("USDC", issuer.publicKey());
  const terms = { line: contractId("line"), usdcSac: usdc.contractId(Networks.TESTNET), settlement: settlement.publicKey() };

  /** The one payment Gaian asks for, or a variation of it. */
  const pay = (change: Partial<Parameters<typeof Operation.payment>[0]> = {}): xdr.Operation =>
    Operation.payment({ destination: deposit, asset: usdc, amount: AMOUNT, ...change });

  /** Gaian's transaction: unsigned, from the settlement account, valid for five minutes. */
  const transaction = (
    operations: xdr.Operation[] = [pay()],
    options: Partial<BuilderOptions> = {},
    source: Account | MuxedAccount = new Account(settlement.publicKey(), "41"),
  ): Transaction => {
    const builder = new TransactionBuilder(source, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime: 0, maxTime: NOW_S + 300 },
      memo: Memo.text(MEMO),
      ...options,
    });
    for (const operation of operations) builder.addOperation(operation);
    return builder.build();
  };

  /** The Gaian order as `GET /api/v2/orders/{id}` answers it: no XDR, memo or token. */
  const order = (change: Partial<Order> = {}): Order => ({
    orderId: ORDER_ID,
    status: 1,
    statusLabel: "awaiting_deposit",
    depositAddress: deposit,
    settlementAmount: AMOUNT,
    ...change,
  });

  /** The order as placeOrder answers it, with its transaction. */
  const placed = (encodedTransaction: string = transaction().toXDR(), change: Partial<Order> = {}): Order =>
    order({ encodedTransaction, memo: MEMO, tokenAddress: `USDC:${issuer.publicKey()}`, ...change });

  /** The spend transaction as the chain port reports it: three shares, three transfers into settlement. */
  const spendEvents = (): TransactionEvents => {
    const amounts = [40_000_000n, 34_567_901n, 24_197_531n];
    return {
      status: "SUCCESS",
      spent: [
        {
          contractId: terms.line,
          spendId: 7,
          orderRef: ORDER_ID,
          shares: payers.map((payer, index) => ({ payer, amount: amounts[index] ?? 0n, fair: amounts[index] ?? 0n })),
        },
      ],
      transfers: payers.map((from, index) => ({ contractId: terms.usdcSac, from, to: terms.settlement, amount: amounts[index] ?? 0n })),
    };
  };

  return { settlement, issuer, deposit, payers, usdc, terms, pay, transaction, order, placed, spendEvents };
}

export type World = ReturnType<typeof makeWorld>;

/** `paymentXdr` as /api/pay/order gives it: the transaction's XDR sealed to the order by the settlement key. */
export const sealed = (world: World, xdr: string, orderId: string = ORDER_ID): string =>
  createSettlementSigner(world.settlement.secret()).seal(orderId, xdr);

/** Deps for `createPayout` in which the whole flow succeeds; a test replaces what it needs. */
export function makeDeps(world: World) {
  const placed = world.placed();
  const gaian = {
    parseQr: vi.fn<GaianPort["parseQr"]>(async () => ({ isValid: true, country: "PH", beneficiaryName: "Botica Santos" })),
    quote: vi.fn<GaianPort["quote"]>(async () => ({
      quoteId: "quo_1",
      fiatAmount: "575.00",
      fiatCurrency: "PHP",
      settlementAmount: AMOUNT,
      exchangeRate: "58.12",
      protocolFeeUsd: "0.05",
      minimumFeeUsd: "0.25",
      expiresAt: NOW_MS + 120_000,
    })),
    placeOrder: vi.fn<GaianPort["placeOrder"]>(async () => placed),
    order: vi.fn<GaianPort["order"]>(async () => world.order()),
    verifyOrder: vi.fn<GaianPort["verifyOrder"]>(async () => ({ status: 1 })),
    rate: vi.fn<GaianPort["rate"]>(async () => [{ country: "PH", currency: "PHP", rate: "58.12" }]),
  };
  const chain = {
    preview: vi.fn<ChainPort["preview"]>(async () => ({ ok: true, shares: world.spendEvents().spent[0]?.shares ?? [] })),
    transactionEvents: vi.fn<ChainPort["transactionEvents"]>(async () => world.spendEvents()),
    spendByOrderRef: vi.fn<ChainPort["spendByOrderRef"]>(async () => 7),
    spendStatus: vi.fn<ChainPort["spendStatus"]>(async () => "Pending"),
    settle: vi.fn<ChainPort["settle"]>(async () => ({ ok: true, txHash: SETTLE_TX })),
    settleTxHash: vi.fn<ChainPort["settleTxHash"]>(async () => SETTLE_TX),
  };
  const payments = {
    status: vi.fn<PaymentRpc["status"]>(async () => "NOT_FOUND"),
    submit: vi.fn<PaymentRpc["submit"]>(async () => "SUCCESS"),
  };
  return {
    gaian,
    gaianUserId: "usr_1",
    chain,
    deployment: async () => world.terms,
    payments,
    sign: createSettlementSigner(world.settlement.secret()),
    now: () => NOW_MS,
  } satisfies PayoutDeps;
}

/** A response's status and JSON body. Fails when the body holds the settlement seed. */
export async function read(world: World, response: Response): Promise<{ status: number; body: unknown }> {
  const text = await response.text();
  expect(text).not.toContain(world.settlement.secret());
  return { status: response.status, body: JSON.parse(text) };
}
