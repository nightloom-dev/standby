// readDeployment: which keys of deployments/testnet.json the server reads. Run against a temporary file.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readDeployment } from "./index.ts";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "standby-deployment-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function file(content: unknown): Promise<URL> {
  const path = join(dir, `${crypto.randomUUID()}.json`);
  await writeFile(path, JSON.stringify(content));
  return pathToFileURL(path);
}

describe("readDeployment", () => {
  it("reads each id from its own key, nested where config.md puts it", async () => {
    const deployment = {
      line: "line-id",
      quakeRegistry: "registry-id",
      usdcSac: "usdc-sac-id",
      settlement: "settlement-id",
      watchers: { usgs: "usgs-id", emsc: "emsc-id", line: "decoy" },
      smartAccount: { accountWasmHash: "wasm-hash", webauthnVerifier: "verifier-id", line: "decoy", settlement: "decoy" },
      // The same names one level off: none of them may be read.
      accountWasmHash: "decoy",
      webauthnVerifier: "decoy",
      contracts: { line: "decoy", quakeRegistry: "decoy", usdcSac: "decoy" },
    };
    expect(await readDeployment(await file(deployment))).toEqual({
      line: "line-id",
      quakeRegistry: "registry-id",
      accountWasmHash: "wasm-hash",
      webauthnVerifier: "verifier-id",
      usdcSac: "usdc-sac-id",
      settlement: "settlement-id",
      watchers: { usgs: "usgs-id", emsc: "emsc-id" },
    });
  });

  it("gives null for a missing id, a non-string id and a missing file", async () => {
    const nulls = { line: null, quakeRegistry: null, accountWasmHash: null, webauthnVerifier: null, usdcSac: null, settlement: null, watchers: { usgs: null, emsc: null } };
    expect(await readDeployment(await file({ line: 7, smartAccount: { accountWasmHash: null } }))).toEqual(nulls);
    expect(await readDeployment(pathToFileURL(join(dir, "absent.json")))).toEqual(nulls);
  });
});
