import { StrKey, hash } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { demoFamilyResponseSchema } from "../../../packages/api/src/index.ts";
import { createDemo, type DemoChain } from "./index.ts";

const NOW = Date.parse("2026-12-20T18:00:00Z");
const MOM = StrKey.encodeContract(hash(new TextEncoder().encode("judge-mom")));
const BAD_CHECKSUM = `C${"A".repeat(55)}`;

function mockChain(overrides: Partial<DemoChain> = {}): DemoChain {
  return {
    linesOf: vi.fn(async () => []),
    payerCount: vi.fn(async () => 0),
    createReplayLine: vi.fn(async () => 12),
    joinDemoPayers: vi.fn(async () => undefined),
    ...overrides,
  };
}

async function seedOk(overrides: Partial<DemoChain> = {}) {
  const chain = mockChain(overrides);
  const response = await createDemo({ chain, now: () => NOW })({ recipient: MOM });
  expect(response.status).toBe(200);
  return { chain, body: demoFamilyResponseSchema.parse(await response.json()) };
}

describe("createDemo", () => {
  it("creates a replay line and joins the three demo payers for a fresh wallet", async () => {
    const { chain, body } = await seedOk();
    expect(body).toEqual({ lineId: 12, reused: false });
    expect(chain.linesOf).toHaveBeenCalledWith(MOM);
    expect(chain.createReplayLine).toHaveBeenCalledWith(MOM, NOW);
    expect(chain.joinDemoPayers).toHaveBeenCalledWith(12);
  });

  it("reuses the recipient's newest funded line without creating another", async () => {
    const { chain, body } = await seedOk({ linesOf: vi.fn(async () => [3, 7]), payerCount: vi.fn(async () => 3) });
    expect(body).toEqual({ lineId: 7, reused: true });
    expect(chain.payerCount).toHaveBeenCalledWith(7);
    expect(chain.createReplayLine).not.toHaveBeenCalled();
    expect(chain.joinDemoPayers).not.toHaveBeenCalled();
  });

  it("joins the demo payers onto an existing empty line rather than duplicating it", async () => {
    const { chain, body } = await seedOk({ linesOf: vi.fn(async () => [9]), payerCount: vi.fn(async () => 0) });
    expect(body).toEqual({ lineId: 9, reused: false });
    expect(chain.createReplayLine).not.toHaveBeenCalled();
    expect(chain.joinDemoPayers).toHaveBeenCalledWith(9);
  });

  it("refuses malformed bodies, G-addresses and invalid contract checksums with 400", async () => {
    const chain = mockChain();
    const run = createDemo({ chain, now: () => NOW });
    const account = StrKey.encodeEd25519PublicKey(hash(new TextEncoder().encode("not-a-contract")));
    for (const body of [undefined, {}, { recipient: "" }, { recipient: account }, { recipient: BAD_CHECKSUM }]) {
      const response = await run(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "BAD_REQUEST" } });
    }
    expect(chain.linesOf).not.toHaveBeenCalled();
  });

  it("answers 500 INTERNAL when the server has no demo payers configured", async () => {
    const response = await createDemo({ chain: null, now: () => NOW })({ recipient: MOM });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "INTERNAL" } });
  });

  it("answers 502 UPSTREAM when the chain call fails", async () => {
    const chain = mockChain({
      createReplayLine: vi.fn(async () => {
        throw new Error("RPC timed out");
      }),
    });
    const response = await createDemo({ chain, now: () => NOW })({ recipient: MOM });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: "UPSTREAM", message: "RPC timed out" } });
  });
});
