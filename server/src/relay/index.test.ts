import { Account, Address, Asset, Keypair, Networks, Operation, StrKey, TransactionBuilder, hash, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { CHANNELS_URL, SEND_FUNCTIONS, checkSend, relaySend, type RelayDeps, type SendAllowList } from "./index.ts";

const contractId = (seed: string) => StrKey.encodeContract(hash(new TextEncoder().encode(seed)));
const LINE = contractId("line");
const WASM = "ab".repeat(32);
const ALLOW: SendAllowList = { line: LINE, accountWasmHash: WASM };
const source = Keypair.random().publicKey();

const invokeArgs = (contract: string, name: string) =>
  new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: name, args: [] });
const invoke = (contract: string, name: string) => xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs(contract, name));

const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
  new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(source).toScAddress(), salt: hash(new Uint8Array(1)) }),
);
const wasm = (hex: string) => xdr.ContractExecutable.contractExecutableWasm(hex);
const deployV2 = (executable: xdr.ContractExecutable) =>
  xdr.HostFunction.hostFunctionTypeCreateContractV2(
    new xdr.CreateContractArgsV2({ contractIdPreimage: preimage, executable, constructorArgs: [] }),
  );
const deployV1 = (executable: xdr.ContractExecutable) =>
  xdr.HostFunction.hostFunctionTypeCreateContract(new xdr.CreateContractArgs({ contractIdPreimage: preimage, executable }));

const authEntry = new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invokeArgs(LINE, "spend")),
    subInvocations: [],
  }),
}).toXdr("base64");

const funcBody = (func: xdr.HostFunction, auth: string[] = [authEntry]) => ({ func: func.toXdr("base64"), auth });

function transaction(...operations: xdr.Operation[]) {
  const builder = new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: Networks.TESTNET });
  for (const operation of operations) builder.addOperation(operation);
  return builder.setTimeout(30).build();
}
const xdrBody = (...operations: xdr.Operation[]) => ({ xdr: transaction(...operations).toEnvelope().toXdr("base64") });
const hostOp = (func: xdr.HostFunction) => Operation.invokeHostFunction({ func, auth: [] });
const payment = Operation.payment({ destination: source, asset: Asset.native(), amount: "1" });

describe("send allow-list (INV-3, server-api.md §6)", () => {
  it("allows each listed line function, as { func, auth } and as { xdr }", () => {
    expect([...SEND_FUNCTIONS].sort()).toEqual(["create_line", "join", "set_home", "spend", "unlock"]);
    for (const name of SEND_FUNCTIONS) {
      const body = funcBody(invoke(LINE, name));
      expect(checkSend(body, ALLOW)).toEqual({ ok: true, params: body });
      const envelope = xdrBody(hostOp(invoke(LINE, name)));
      expect(checkSend(envelope, ALLOW)).toEqual({ ok: true, params: envelope });
    }
  });

  it("allows a deploy of the smart-account WASM, by either create-contract function", () => {
    for (const func of [deployV2(wasm(WASM)), deployV1(wasm(WASM))]) {
      expect(checkSend(funcBody(func, []), { line: null, accountWasmHash: WASM.toUpperCase() })).toMatchObject({ ok: true });
      expect(checkSend(xdrBody(hostOp(func)), ALLOW)).toMatchObject({ ok: true });
    }
  });

  it("refuses another contract, another function, settle and attest", () => {
    const calls = [invoke(contractId("other"), "spend"), ...["preview", "settle", "attest", "Spend", ""].map((name) => invoke(LINE, name))];
    for (const func of calls) {
      expect(checkSend(funcBody(func), ALLOW)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
      expect(checkSend(xdrBody(hostOp(func)), ALLOW)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    }
  });

  it("refuses a deploy of other code and a WASM upload", () => {
    const stellarAsset = xdr.ContractExecutable.contractExecutableStellarAsset();
    const others = [
      deployV2(wasm("cd".repeat(32))),
      deployV1(wasm("cd".repeat(32))),
      deployV2(stellarAsset),
      xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array(8)),
    ];
    for (const func of others) {
      expect(checkSend(funcBody(func, []), ALLOW)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    }
  });

  it("refuses an envelope with two operations, a non-Soroban operation or a fee bump", () => {
    const spend = hostOp(invoke(LINE, "spend"));
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(source, "200", transaction(spend), Networks.TESTNET);
    const envelopes = [xdrBody(spend, spend), xdrBody(payment), xdrBody(spend, payment), { xdr: feeBump.toEnvelope().toXdr("base64") }];
    for (const body of envelopes) {
      expect(checkSend(body, ALLOW)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    }
  });

  it("answers 400 for garbage, for base64 that is not canonical and for a body of another shape", () => {
    const good = funcBody(invoke(LINE, "spend"));
    const envelope = xdrBody(hostOp(invoke(LINE, "spend")));
    const bodies: unknown[] = [
      null,
      "spend",
      [good],
      {},
      { func: good.func },
      { auth: good.auth },
      { func: "!!!! not base64", auth: [] },
      { func: "AAAA", auth: [] },
      { func: ` ${good.func}`, auth: [] },
      { func: `${good.func}AAAA`, auth: [] },
      { func: good.func, auth: "none" },
      { func: good.func, auth: [7] },
      { func: good.func, auth: ["AAAA"] },
      { func: 7, auth: [] },
      { xdr: "garbage" },
      { xdr: good.func },
      { xdr: 7 },
      // Both shapes at once, and parameters that Channels knows but this relay does not pass.
      { ...good, ...envelope },
      { ...good, skipWait: true },
      { ...envelope, fundRelayerId: "other" },
      { getTransaction: { transactionId: "1" } },
    ];
    for (const body of bodies) {
      expect(checkSend(body, ALLOW)).toMatchObject({ ok: false, status: 400, code: "BAD_REQUEST" });
    }
  });

  it("allows nothing while the deployment has no ids: never an open relay", () => {
    const empty: SendAllowList = { line: null, accountWasmHash: null };
    for (const func of [invoke(LINE, "spend"), deployV2(wasm(WASM)), deployV1(wasm(WASM))]) {
      expect(checkSend(funcBody(func), empty)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
      expect(checkSend(xdrBody(hostOp(func)), empty)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    }
  });
});

describe("relaySend", () => {
  const confirmed = { transactionId: "tx-1", hash: "ab".repeat(32), status: "confirmed" };

  function setup(reply: () => Promise<Response>, deps: Partial<RelayDeps> = {}) {
    const fetch = vi.fn<typeof globalThis.fetch>(reply);
    const send = (bodyText: string) => relaySend(bodyText, { allowList: async () => ALLOW, apiKey: "test-key", fetch, ...deps });
    return { fetch, send };
  }

  it("forwards an allowed body byte for byte inside `params`, with the key as a Bearer token", async () => {
    const reply = { success: true, data: { ...confirmed, extra: 1 }, metadata: { logs: ["internal"] }, error: null };
    // The exact text the kit's relayer client posts: JSON.stringify({ func, auth }) or ({ xdr }).
    for (const kitBody of [JSON.stringify(funcBody(invoke(LINE, "join"))), JSON.stringify(xdrBody(hostOp(deployV2(wasm(WASM)))))]) {
      const { fetch, send } = setup(async () => Response.json(reply));
      expect(await send(kitBody)).toEqual({ ok: true, answer: { success: true, data: confirmed } });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0] ?? [];
      expect(url).toBe(CHANNELS_URL);
      expect(init?.body).toBe(`{"params":${kitBody}}`);
      expect(init?.method).toBe("POST");
      expect(init?.headers).toEqual({ "content-type": "application/json", authorization: "Bearer test-key" });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("forwards nothing that the allow-list refuses or cannot read", async () => {
    const { fetch, send } = setup(async () => Response.json({ success: true, data: confirmed }));
    expect(await send(JSON.stringify(funcBody(invoke(LINE, "settle"))))).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    expect(await send(JSON.stringify(xdrBody(payment)))).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    expect(await send("{nope")).toMatchObject({ ok: false, status: 400, code: "BAD_REQUEST" });
    expect(await send('{"func":"garbage","auth":[]}')).toMatchObject({ ok: false, status: 400, code: "BAD_REQUEST" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards nothing while the deployment has no ids or the Channels key is not set", async () => {
    const body = JSON.stringify(funcBody(invoke(LINE, "spend")));
    const undeployed = setup(async () => Response.json({}), { allowList: async () => ({ line: null, accountWasmHash: null }) });
    expect(await undeployed.send(body)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    expect(undeployed.fetch).not.toHaveBeenCalled();

    for (const apiKey of [undefined, ""]) {
      const keyless = setup(async () => Response.json({}), { apiKey });
      expect(await keyless.send(body)).toMatchObject({ ok: false, status: 500, code: "INTERNAL" });
      expect(keyless.fetch).not.toHaveBeenCalled();
    }
  });

  it("answers 502 when Channels fails, refuses, times out or answers something else", async () => {
    const body = JSON.stringify(funcBody(invoke(LINE, "spend")));
    const pluginError = { success: false, error: "Too many transactions queued", data: { code: "POOL_CAPACITY", details: {} } };
    const replies: (() => Promise<Response>)[] = [
      async () => new Response("Internal Server Error", { status: 500 }),
      async () => Response.json(pluginError, { status: 400 }),
      async () => Response.json({ success: false, error: "Unauthorized" }, { status: 401 }),
      async () => Response.json({ success: true, data: null }),
      async () => Response.json("ok"),
      async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      },
    ];
    for (const reply of replies) {
      expect(await setup(reply).send(body)).toMatchObject({ ok: false, status: 502, code: "UPSTREAM" });
    }
    const refused = await setup(async () => Response.json(pluginError, { status: 400 })).send(body);
    expect(refused).toMatchObject({ message: "Channels answered HTTP 400: Too many transactions queued (POOL_CAPACITY)" });
    const down = await setup(async () => new Response("Bad Gateway", { status: 502 })).send(body);
    expect(down).toMatchObject({ message: "Channels answered HTTP 502: no error text (no code)" });
  });
});
