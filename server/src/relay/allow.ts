// The write allow-list of POST /api/send (server-api.md §6): which host function may be relayed
// and which authorization entries may travel with it. The shapes are the ones smart-account-kit
// 0.11.1 sends; docs/modules/relay.md names the source lines they were read from.
import { Address, xdr } from "@stellar/stellar-sdk";

/** The `line` functions a browser may call. `settle` and `attest` are signed by the server. */
export const SEND_FUNCTIONS: ReadonlySet<string> = new Set(["create_line", "join", "set_home", "unlock", "spend"]);

/** Public ids from deployments/testnet.json. A null id allows nothing of its kind. */
export type SendAllowList = { line: string | null; accountWasmHash: string | null; webauthnVerifier: string | null };

// A passkey signer's key data: the uncompressed P-256 key (65 bytes, the first is 4), then the credential id.
const P256_KEY_BYTES = 65;

/**
 * The kit's wallet constructor and nothing else: one signer `External(verifier, key data)` and
 * an empty policy map. The expected arguments are rebuilt around the key data and compared as
 * XDR, so no second signer, policy, extra argument or other address fits.
 */
function isWalletConstructor(args: xdr.ScVal[], verifier: string): boolean {
  const signers = args[0];
  const signer = signers?.type === "scvVec" ? signers.vec?.[0] : undefined;
  const keyData = signer?.type === "scvVec" ? signer.vec?.[2] : undefined;
  if (keyData?.type !== "scvBytes") return false;
  const key = keyData.bytes.toBytes();
  const external = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), Address.fromString(verifier).toScVal(), keyData]);
  const expected = [xdr.ScVal.scvVec([external]), xdr.ScVal.scvMap([])];
  return key.length > P256_KEY_BYTES && key[0] === 4 && xdr.ScVal.scvVec(args).equals(xdr.ScVal.scvVec(expected));
}

/** Whether `func` is on the allow-list: a listed `line` call, or the kit's wallet deploy. */
export function isAllowed(func: xdr.HostFunction, allow: SendAllowList): boolean {
  switch (func.type) {
    case "hostFunctionTypeInvokeContract": {
      const { contractAddress, functionName } = func.invokeContract;
      return (
        allow.line !== null &&
        contractAddress.equals(Address.fromString(allow.line).toScAddress()) &&
        SEND_FUNCTIONS.has(functionName.toString())
      );
    }
    case "hostFunctionTypeCreateContractV2": {
      const { contractIdPreimage, executable, constructorArgs } = func.createContractV2;
      return (
        allow.accountWasmHash !== null &&
        allow.webauthnVerifier !== null &&
        contractIdPreimage.type === "contractIdPreimageFromAddress" &&
        executable.type === "contractExecutableWasm" &&
        xdr.encodeBytes(executable.wasmHash.toBytes(), "hex") === allow.accountWasmHash.toLowerCase() &&
        isWalletConstructor(constructorArgs, allow.webauthnVerifier)
      );
    }
    default:
      return false;
  }
}

/**
 * Whether these entries may travel with an allowed `func` in `{ func, auth }`. There the
 * relayer's channel account is the transaction source, so an entry with source-account
 * credentials would make that account authorize whatever the entry names. Only address
 * credentials pass, and every entry must be rooted at `func` itself.
 */
export function isAuthAllowed(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): boolean {
  if (func.type === "hostFunctionTypeCreateContractV2") {
    // The entry the kit signs with the deployer key: alone, and with nothing below its root.
    const [entry, ...others] = auth;
    const preimage = func.createContractV2.contractIdPreimage;
    if (!entry || others.length > 0 || preimage.type !== "contractIdPreimageFromAddress") return false;
    const { credentials, rootInvocation: root } = entry;
    return (
      credentials.type === "sorobanCredentialsAddress" &&
      credentials.address.address.equals(preimage.fromAddress.address) &&
      root.function.type === "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" &&
      root.function.createContractV2HostFn.equals(func.createContractV2) &&
      root.subInvocations.length === 0
    );
  }
  if (func.type !== "hostFunctionTypeInvokeContract") return false;
  // The wallet's entries come back from simulation and the kit keeps their credential version:
  // V1 or the address-bound V2. Calls nested under the root (join's usdc.approve) are the signer's own.
  return auth.every(
    ({ credentials, rootInvocation: root }) =>
      (credentials.type === "sorobanCredentialsAddress" || credentials.type === "sorobanCredentialsAddressV2") &&
      root.function.type === "sorobanAuthorizedFunctionTypeContractFn" &&
      root.function.contractFn.equals(func.invokeContract),
  );
}
