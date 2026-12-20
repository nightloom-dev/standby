import { contract, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { createChainPorts, read } from "./index.ts";

const LINE = "CBW4YZYJWARFL6KBDGCL64KIEMIIRVXXLE5HWVXF5OGNIHLCRE5M4CQL";
const RECIPIENT = "GDQW372GDTPO4UQCALRCDJOX7ESZGMIWSQ6C2XEEQ6GKFQYGRT5CGJQI";

const simulated = (simulation: unknown, result?: unknown) => ({ simulation, result }) as unknown as contract.AssembledTransaction<unknown>;

describe("reading a simulation", () => {
  it("names the line's refusal", () => {
    const tx = simulated({ error: "HostError: Error(Contract, #9)" });
    expect(() => read(tx)).toThrow(expect.objectContaining({ code: "OverLimit" }));
  });

  it("answers UPSTREAM for any other failure and the result otherwise", () => {
    expect(() => read(simulated({ error: "boom" }))).toThrow(expect.objectContaining({ code: "UPSTREAM" }));
    expect(read(simulated({}, 5))).toBe(5);
  });
});

it("lists the recipient's lines from line_created events", async () => {
  const created = (lineId: number, recipient: string) => ({
    topic: [xdr.ScVal.scvSymbol("line_created"), nativeToScVal(lineId, { type: "u32" })],
    value: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("recipient"), val: nativeToScVal(recipient) })]),
  });
  vi.spyOn(rpc.Server.prototype, "getHealth").mockResolvedValue({ oldestLedger: 1 } as rpc.Api.GetHealthResponse);
  vi.spyOn(rpc.Server.prototype, "getEvents").mockResolvedValue({
    events: [created(1, RECIPIENT), created(2, "someone else"), created(3, RECIPIENT)],
    cursor: `${10n << 32n}-0`,
    latestLedger: 10,
  } as unknown as rpc.Api.GetEventsResponse);
  const ports = createChainPorts({
    rpcUrl: "https://rpc.example",
    line: LINE,
    quakeRegistry: LINE,
    usdcSac: LINE,
    reflectorFx: LINE,
    sign: async () => ({ hash: "" }),
    signer: async () => RECIPIENT,
  });
  await expect(ports.linesOf(RECIPIENT)).resolves.toEqual([1, 3]);
  vi.restoreAllMocks();
});
