// The write allow-list through the module's entry: which host function and which authorization
// entries `checkSend` lets through. Every key and id is made at run time.
import { Account, Address, Asset, Keypair, Networks, Operation, StrKey, TransactionBuilder, hash, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { SEND_FUNCTIONS, checkSend, type SendAllowList } from "./index.ts";

const contractId = (seed: string) => StrKey.encodeContract(hash(new TextEncoder().encode(seed)));
const LINE = contractId("line");
const VERIFIER = contractId("verifier");
const WALLET = contractId("wallet");
const USDC = contractId("usdc");
const WASM = "ab".repeat(32);
const ALLOW: SendAllowList = { line: LINE, accountWasmHash: WASM, webauthnVerifier: VERIFIER };
const deployer = Keypair.random().publicKey();
const REFUSED = { ok: false, status: 403, code: "NOT_ALLOWED" };

const scAddress = (id: string) => Address.fromString(id).toScAddress();
const invokeArgs = (contract: string, name: string, args: xdr.ScVal[] = []) =>
  new xdr.InvokeContractArgs({ contractAddress: scAddress(contract), functionName: name, args });
const invoke = (args: xdr.InvokeContractArgs) => xdr.HostFunction.hostFunctionTypeInvokeContract(args);

// The kit's key data: the 65-byte uncompressed P-256 key (first byte 4), then the credential id.
const keyData = (length = 85, first = 4) => new Uint8Array(length).fill(7).fill(first, 0, 1);
const external = (verifier = VERIFIER, key = keyData()) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), Address.fromString(verifier).toScVal(), xdr.ScVal.scvBytes(key)]);
const NO_POLICIES = xdr.ScVal.scvMap([]);
const walletArgs = (signers: xdr.ScVal[] = [external()], policies: xdr.ScVal = NO_POLICIES) => [xdr.ScVal.scvVec(signers), policies];

const fromAddress = (address = deployer, salt = 1) =>
  xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: scAddress(address), salt: hash(new Uint8Array(salt)) }),
  );
type Create = ConstructorParameters<typeof xdr.CreateContractArgsV2>[0];
const create = (changes: Partial<Create> = {}) =>
  new xdr.CreateContractArgsV2({
    contractIdPreimage: fromAddress(),
    executable: xdr.ContractExecutable.contractExecutableWasm(WASM),
    constructorArgs: walletArgs(),
    ...changes,
  });
const deploy = (args: xdr.CreateContractArgsV2) => xdr.HostFunction.hostFunctionTypeCreateContractV2(args);

const credentials = (address: string) =>
  new xdr.SorobanAddressCredentials({ address: scAddress(address), nonce: 7n, signatureExpirationLedger: 1000, signature: xdr.ScVal.scvVoid() });
const v1 = (address: string) => xdr.SorobanCredentials.sorobanCredentialsAddress(credentials(address));
const v2 = (address: string) => xdr.SorobanCredentials.sorobanCredentialsAddressV2(credentials(address));
const withDelegates = xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(
  new xdr.SorobanAddressCredentialsWithDelegates({ addressCredentials: credentials(WALLET), delegates: [] }),
);
const sourceAccount = xdr.SorobanCredentials.sorobanCredentialsSourceAccount();

const invocation = (fn: xdr.SorobanAuthorizedFunction, subInvocations: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations });
const callFn = (args: xdr.InvokeContractArgs) => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args);
const createFn = (args: xdr.CreateContractArgsV2) => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(args);
const entry = (creds: xdr.SorobanCredentials, rootInvocation: xdr.SorobanAuthorizedInvocation) =>
  new xdr.SorobanAuthorizationEntry({ credentials: creds, rootInvocation }).toXdr("base64");

/** A call as the kit sends it after a passkey signed: the wallet's entry, rooted at the call itself. */
const callBody = (args: xdr.InvokeContractArgs, auth = [entry(v2(WALLET), invocation(callFn(args)))]) => ({
  func: invoke(args).toXdr("base64"),
  auth,
});
/** A wallet deploy as the kit sends it: the deployer's entry, rooted at the same create-contract. */
const deployBody = (args: xdr.CreateContractArgsV2, auth = [entry(v1(deployer), invocation(createFn(args)))]) => ({
  func: deploy(args).toXdr("base64"),
  auth,
});
const xdrBody = (func: xdr.HostFunction) => {
  const builder = new TransactionBuilder(new Account(deployer, "1"), { fee: "100", networkPassphrase: Networks.TESTNET });
  const transaction = builder.addOperation(Operation.invokeHostFunction({ func, auth: [] })).setTimeout(30).build();
  return { xdr: transaction.toEnvelope().toXdr("base64") };
};

describe("host function (server-api.md §6)", () => {
  it("allows each listed line function, as { func, auth } and as { xdr }", () => {
    expect([...SEND_FUNCTIONS].sort()).toEqual(["create_line", "join", "set_home", "spend", "unlock"]);
    for (const name of SEND_FUNCTIONS) {
      const body = callBody(invokeArgs(LINE, name, [xdr.ScVal.scvU32(1)]));
      expect(checkSend(body, ALLOW)).toEqual({ ok: true, params: body });
      const envelope = xdrBody(invoke(invokeArgs(LINE, name)));
      expect(checkSend(envelope, ALLOW)).toEqual({ ok: true, params: envelope });
    }
  });

  it("refuses another contract, another function, settle and attest", () => {
    const calls = [invokeArgs(contractId("other"), "spend"), ...["preview", "settle", "attest", "Spend", ""].map((name) => invokeArgs(LINE, name))];
    for (const args of calls) {
      expect(checkSend(callBody(args), ALLOW)).toMatchObject(REFUSED);
      expect(checkSend(xdrBody(invoke(args)), ALLOW)).toMatchObject(REFUSED);
    }
  });

  it("allows the kit's wallet deploy: V2, an address preimage, the WASM hash, one passkey signer, no policy", () => {
    const body = deployBody(create());
    expect(checkSend(body, ALLOW)).toEqual({ ok: true, params: body });
    expect(checkSend(body, { ...ALLOW, line: null, accountWasmHash: WASM.toUpperCase() })).toMatchObject({ ok: true });
    expect(checkSend(xdrBody(deploy(create())), ALLOW)).toMatchObject({ ok: true });
    // The credential id is the only part of the key data that varies in length.
    const longKey = create({ constructorArgs: walletArgs([external(VERIFIER, keyData(66))]) });
    expect(checkSend(deployBody(longKey), ALLOW)).toMatchObject({ ok: true });
  });

  it("refuses a deploy of other code, from an asset, by the old create-contract function, and a WASM upload", () => {
    const old = new xdr.CreateContractArgs({ contractIdPreimage: fromAddress(), executable: xdr.ContractExecutable.contractExecutableWasm(WASM) });
    const others = [
      deploy(create({ executable: xdr.ContractExecutable.contractExecutableWasm("cd".repeat(32)) })),
      deploy(create({ executable: xdr.ContractExecutable.contractExecutableStellarAsset() })),
      deploy(create({ contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAsset(Asset.native().toXdrObject()) })),
      xdr.HostFunction.hostFunctionTypeCreateContract(old),
      xdr.HostFunction.hostFunctionTypeUploadContractWasm(new Uint8Array(8)),
    ];
    for (const func of others) {
      expect(checkSend({ func: func.toXdr("base64"), auth: [] }, ALLOW)).toMatchObject(REFUSED);
      expect(checkSend(xdrBody(func), ALLOW)).toMatchObject(REFUSED);
    }
  });

  it("refuses a deploy whose constructor arguments are not exactly the kit's", () => {
    const policy = new xdr.ScMapEntry({ key: Address.fromString(contractId("policy")).toScVal(), val: xdr.ScVal.scvVoid() });
    const delegated = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Delegated"), Address.fromString(contractId("other")).toScVal()]);
    const padded = xdr.ScVal.scvVec([...(external().vec ?? []), Address.fromString(contractId("other")).toScVal()]);
    const renamed = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("external"), ...(external().vec ?? []).slice(1)]);
    const wrong: xdr.ScVal[][] = [
      [],
      [xdr.ScVal.scvVec([external()])],
      [...walletArgs(), Address.fromString(contractId("other")).toScVal()],
      [NO_POLICIES, xdr.ScVal.scvVec([external()])],
      walletArgs([]),
      walletArgs([external(), external()]),
      walletArgs([external(contractId("other"))]),
      walletArgs([external(deployer)]),
      walletArgs([delegated]),
      walletArgs([padded]),
      walletArgs([renamed]),
      walletArgs([external(VERIFIER, keyData(65))]),
      walletArgs([external(VERIFIER, keyData(85, 3))]),
      walletArgs([external(VERIFIER, new Uint8Array(0))]),
      walletArgs([external()], xdr.ScVal.scvMap([policy])),
      walletArgs([external()], xdr.ScVal.scvMap(null)),
      walletArgs([external()], xdr.ScVal.scvVoid()),
      walletArgs([external()], xdr.ScVal.scvVec([Address.fromString(contractId("policy")).toScVal()])),
    ];
    for (const constructorArgs of wrong) {
      const args = create({ constructorArgs });
      expect(checkSend(deployBody(args), ALLOW)).toMatchObject(REFUSED);
      expect(checkSend(xdrBody(deploy(args)), ALLOW)).toMatchObject(REFUSED);
    }
  });

  it("allows nothing while the deployment has no ids: never an open relay", () => {
    const empty: SendAllowList = { line: null, accountWasmHash: null, webauthnVerifier: null };
    const bodies = [callBody(invokeArgs(LINE, "spend")), xdrBody(invoke(invokeArgs(LINE, "spend"))), deployBody(create()), xdrBody(deploy(create()))];
    for (const body of bodies) expect(checkSend(body, empty)).toMatchObject(REFUSED);
    // A deploy needs both smart-account ids.
    for (const missing of [{ accountWasmHash: null }, { webauthnVerifier: null }]) {
      expect(checkSend(deployBody(create()), { ...ALLOW, ...missing })).toMatchObject(REFUSED);
      expect(checkSend(xdrBody(deploy(create())), { ...ALLOW, ...missing })).toMatchObject(REFUSED);
    }
  });
});

describe("authorization entries of { func, auth }", () => {
  const spend = invokeArgs(LINE, "spend", [xdr.ScVal.scvU32(1), xdr.ScVal.scvString("order-1")]);
  const approve = invocation(callFn(invokeArgs(USDC, "approve", [Address.fromString(WALLET).toScVal()])));

  it("allows address credentials of either version, sub-invocations, several entries and none", () => {
    const signed = [
      [entry(v1(WALLET), invocation(callFn(spend)))],
      [entry(v2(WALLET), invocation(callFn(spend)))],
      // `join` carries the nested usdc.approve under its root (line.md §3).
      [entry(v2(WALLET), invocation(callFn(spend), [approve]))],
      [entry(v2(WALLET), invocation(callFn(spend))), entry(v1(deployer), invocation(callFn(spend)))],
      [],
    ];
    for (const auth of signed) expect(checkSend(callBody(spend, auth), ALLOW)).toMatchObject({ ok: true });
  });

  it("refuses source-account credentials: the relayer's channel account would be the one that authorizes", () => {
    const asSource = entry(sourceAccount, invocation(callFn(spend)));
    expect(checkSend(callBody(spend, [asSource]), ALLOW)).toMatchObject(REFUSED);
    expect(checkSend(callBody(spend, [entry(v2(WALLET), invocation(callFn(spend))), asSource]), ALLOW)).toMatchObject(REFUSED);
    // Rooted at the allowed call, but carrying a transfer out of the source account below it.
    const drain = invocation(callFn(invokeArgs(USDC, "transfer", [Address.fromString(WALLET).toScVal()])));
    expect(checkSend(callBody(spend, [entry(sourceAccount, invocation(callFn(spend), [drain]))]), ALLOW)).toMatchObject(REFUSED);
    expect(checkSend(deployBody(create(), [entry(sourceAccount, invocation(createFn(create())))]), ALLOW)).toMatchObject(REFUSED);
  });

  it("refuses credentials with delegates, which the kit never sends", () => {
    expect(checkSend(callBody(spend, [entry(withDelegates, invocation(callFn(spend)))]), ALLOW)).toMatchObject(REFUSED);
  });

  it("refuses an entry whose root invocation is not the call itself", () => {
    const roots = [
      callFn(invokeArgs(LINE, "join", spend.args)),
      callFn(invokeArgs(USDC, "spend", spend.args)),
      callFn(invokeArgs(LINE, "spend", [xdr.ScVal.scvU32(2), xdr.ScVal.scvString("order-1")])),
      callFn(invokeArgs(LINE, "spend")),
      callFn(invokeArgs(USDC, "transfer", [Address.fromString(WALLET).toScVal()])),
      createFn(create()),
    ];
    for (const root of roots) {
      expect(checkSend(callBody(spend, [entry(v2(WALLET), invocation(root))]), ALLOW)).toMatchObject(REFUSED);
    }
  });

  it("refuses a deploy whose entry is not the deployer's own, alone, rooted at the same create-contract", () => {
    const args = create();
    const good = entry(v1(deployer), invocation(createFn(args)));
    const auths = [
      [],
      [good, good],
      [good, entry(v2(WALLET), invocation(callFn(spend)))],
      [entry(v2(deployer), invocation(createFn(args)))],
      [entry(v1(Keypair.random().publicKey()), invocation(createFn(args)))],
      [entry(v1(deployer), invocation(createFn(create({ contractIdPreimage: fromAddress(deployer, 2) }))))],
      [entry(v1(deployer), invocation(createFn(create({ constructorArgs: walletArgs([external(VERIFIER, keyData(90))]) }))))],
      [entry(v1(deployer), invocation(callFn(spend)))],
      [entry(v1(deployer), invocation(createFn(args), [approve]))],
    ];
    for (const auth of auths) expect(checkSend(deployBody(args, auth), ALLOW)).toMatchObject(REFUSED);
  });
});

describe("body shape", () => {
  it("answers 400 for garbage, for base64 that is not canonical and for a body of another shape", () => {
    const good = callBody(invokeArgs(LINE, "spend"));
    const envelope = xdrBody(invoke(invokeArgs(LINE, "spend")));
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
      { func: good.func, auth: [...good.auth, ` ${good.auth[0]}`] },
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

  it("refuses an envelope with two operations, a non-Soroban operation or a fee bump", () => {
    const spend = Operation.invokeHostFunction({ func: invoke(invokeArgs(LINE, "spend")), auth: [] });
    const payment = Operation.payment({ destination: deployer, asset: Asset.native(), amount: "1" });
    const transaction = (...operations: xdr.Operation[]) => {
      const builder = new TransactionBuilder(new Account(deployer, "1"), { fee: "100", networkPassphrase: Networks.TESTNET });
      for (const operation of operations) builder.addOperation(operation);
      return builder.setTimeout(30).build();
    };
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(deployer, "200", transaction(spend), Networks.TESTNET);
    const envelopes = [transaction(spend, spend), transaction(payment), transaction(spend, payment), feeBump];
    for (const signed of envelopes) {
      expect(checkSend({ xdr: signed.toEnvelope().toXdr("base64") }, ALLOW)).toMatchObject(REFUSED);
    }
  });
});
