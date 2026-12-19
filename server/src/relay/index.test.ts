// relaySend: what goes to Channels and how its answers come back. The allow-list rules are in allow.test.ts.
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { Account, Address, Asset, Keypair, Networks, Operation, StrKey, TransactionBuilder, hash, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNELS_URL, relaySend, type RelayDeps, type SendAllowList } from "./index.ts";

const contractId = (seed: string) => StrKey.encodeContract(hash(new TextEncoder().encode(seed)));
const LINE = contractId("line");
const ALLOW: SendAllowList = { line: LINE, accountWasmHash: "ab".repeat(32), webauthnVerifier: contractId("verifier") };
const source = Keypair.random().publicKey();

const invoke = (contract: string, name: string) =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: name, args: [] }),
  );
const funcBody = (func: xdr.HostFunction) => ({ func: func.toXdr("base64"), auth: [] as string[] });
const xdrBody = (operation: xdr.Operation) => {
  const builder = new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: Networks.TESTNET });
  return { xdr: builder.addOperation(operation).setTimeout(30).build().toEnvelope().toXdr("base64") };
};
const hostOp = (func: xdr.HostFunction) => Operation.invokeHostFunction({ func, auth: [] });
const payment = Operation.payment({ destination: source, asset: Asset.native(), amount: "1" });

afterEach(() => vi.restoreAllMocks());

describe("relaySend", () => {
  const confirmed = { transactionId: "tx-1", hash: "ab".repeat(32), status: "confirmed" };

  function setup(reply: typeof globalThis.fetch, deps: Partial<RelayDeps> = {}) {
    const fetch = vi.fn<typeof globalThis.fetch>(reply);
    const send = (bodyText: string) => relaySend(bodyText, { allowList: async () => ALLOW, apiKey: "test-key", fetch, ...deps });
    return { fetch, send };
  }

  it("forwards an allowed body byte for byte inside `params`, with the key as a Bearer token", async () => {
    const reply = { success: true, data: { ...confirmed, extra: 1 }, metadata: { logs: ["internal"] }, error: null };
    // The exact text the kit's relayer client posts: JSON.stringify({ func, auth }) or ({ xdr }).
    for (const kitBody of [JSON.stringify(funcBody(invoke(LINE, "join"))), JSON.stringify(xdrBody(hostOp(invoke(LINE, "spend"))))]) {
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
    const undeployed = setup(async () => Response.json({}), { allowList: async () => ({ line: null, accountWasmHash: null, webauthnVerifier: null }) });
    expect(await undeployed.send(body)).toMatchObject({ ok: false, status: 403, code: "NOT_ALLOWED" });
    expect(undeployed.fetch).not.toHaveBeenCalled();

    for (const apiKey of [undefined, ""]) {
      const keyless = setup(async () => Response.json({}), { apiKey });
      expect(await keyless.send(body)).toMatchObject({ ok: false, status: 500, code: "INTERNAL" });
      expect(keyless.fetch).not.toHaveBeenCalled();
    }
  });

  it("forwards the checked values, not the request text: a duplicate key cannot ride along", async () => {
    const { fetch, send } = setup(async () => Response.json({ success: true, data: confirmed }));
    const settle = invoke(LINE, "settle").toXdr("base64");
    const spend = funcBody(invoke(LINE, "spend"));
    // JSON.parse keeps the last value of a repeated key. A parser that keeps the first would read `settle`.
    const text = `{"func":"${settle}","func":"${spend.func}","auth":["unchecked"],"auth":[]}`;
    expect(await send(text)).toMatchObject({ ok: true });
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(init?.body).toBe(JSON.stringify({ params: spend }));
    expect(init?.body).not.toContain(settle);
  });

  it("answers 502 when Channels fails, refuses, times out or answers something else", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = JSON.stringify(funcBody(invoke(LINE, "spend")));
    const pluginError = { success: false, error: "Too many transactions queued", data: { code: "POOL_CAPACITY", details: {} } };
    const timeout = async (): Promise<Response> => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    const offline = async (): Promise<Response> => {
      throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND channels.openzeppelin.com") });
    };
    const replies: (typeof globalThis.fetch)[] = [
      async () => new Response("Internal Server Error", { status: 500 }),
      async () => Response.json(pluginError, { status: 400 }),
      async () => Response.json({ success: false, error: "Unauthorized" }, { status: 401 }),
      async () => Response.json({ success: true, data: null }),
      async () => Response.json("ok"),
      timeout,
      offline,
    ];
    for (const reply of replies) {
      expect(await setup(reply).send(body)).toMatchObject({ ok: false, status: 502, code: "UPSTREAM" });
    }
    const refused = await setup(async () => Response.json(pluginError, { status: 400 })).send(body);
    expect(refused).toMatchObject({ message: "Channels answered HTTP 400: Too many transactions queued (POOL_CAPACITY)" });
    const down = await setup(async () => new Response("Bad Gateway", { status: 502 })).send(body);
    expect(down).toMatchObject({ message: "Channels answered HTTP 502: no error text (no code)" });
    // A request that got no answer has one of two fixed texts, whatever the error said.
    expect(await setup(timeout).send(body)).toMatchObject({ message: "Channels did not answer within 30 s" });
    expect(await setup(offline).send(body)).toMatchObject({ message: "The request to Channels failed" });
    expect(log).toHaveBeenLastCalledWith("relay: the request to Channels failed", "TypeError");
  });

  it("never repeats the Channels key: not in the answer and not in the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const parts = [randomUUID(), randomUUID(), randomUUID()];
    const apiKey = `${parts[0]}\r\n${parts[1]}\0${parts[2]}`;
    // The first thing undici's fetch does, without the network: it builds the request, and a
    // control character in a header value makes that throw.
    let thrown: unknown;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      try {
        new Request(input, init);
      } catch (cause) {
        thrown = cause;
        throw cause;
      }
      return Response.json({ success: true, data: confirmed });
    };
    const result = await setup(fetch, { apiKey }).send(JSON.stringify(funcBody(invoke(LINE, "spend"))));
    // The premise: the error's own message quotes the header value, key included.
    expect(String(thrown)).toContain(parts[0]);
    expect(result).toEqual({ ok: false, status: 502, code: "UPSTREAM", message: "The request to Channels failed" });
    const seen = inspect([result, log.mock.calls], { depth: 8 });
    for (const part of parts) expect(seen).not.toContain(part);
    expect(log).toHaveBeenCalledWith("relay: the request to Channels failed", "TypeError");
  });
});
