// AC-03, first half: "Create wallet" makes a passkey smart account on testnet, and the browser
// talks only to its own origin on the way (INV-3).
// Needs the testnet RPC and a Channels key in the server environment, so it is not part of
// scripts/verify: LIVE=1 npx playwright test
import { expect, test } from "@playwright/test";

test.skip(!process.env.LIVE, "needs live services: run with LIVE=1");

type Wallet = { contractId: string; credentialId: string };
type WalletModule = { createWallet(userName: string): Promise<Wallet>; connectWallet(): Promise<Wallet> };
type Outcome = { wallet: Wallet } | { error: { code?: string; message?: string } };

const WALLET_ENTRY = "/src/wallet/index.ts";
const RPC_READS = ["getLatestLedger", "getLedgerEntries", "getTransaction", "simulateTransaction"];

test("create wallet: a passkey, then a sponsored deploy through /api/send", async ({ page, baseURL }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const otherHosts: string[] = [];
  const rpcMethods: string[] = [];
  const sendAnswers: Promise<{ keys: string[]; status: number; body: unknown }>[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== baseURL) otherHosts.push(request.url());
    if (url.pathname === "/api/rpc") rpcMethods.push(request.postDataJSON().method);
  });
  page.on("response", (response) => {
    if (new URL(response.url()).pathname !== "/api/send") return;
    const keys = Object.keys(response.request().postDataJSON()).sort();
    sendAnswers.push(response.json().then((body: unknown) => ({ keys, status: response.status(), body })));
  });

  await page.goto("/");
  const created: Outcome = await page.evaluate(async (entry) => {
    const wallet: WalletModule = await import(entry);
    try {
      return { wallet: await wallet.createWallet("mom") };
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      return { error: { code, message } };
    }
  }, WALLET_ENTRY);
  const sends = await Promise.all(sendAnswers);
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  console.log("wallet e2e:", JSON.stringify({ passkeys: credentials.length, rpcMethods, sends, created, otherHosts }));

  await test.step("the passkey exists on the authenticator", () => {
    expect(credentials).toHaveLength(1);
  });
  await test.step("the browser called only its own origin, and only read methods on /api/rpc", () => {
    expect(otherHosts).toEqual([]);
    expect(rpcMethods).toContain("simulateTransaction");
    expect(rpcMethods.filter((method) => !RPC_READS.includes(method))).toEqual([]);
  });
  await test.step("the deploy went to /api/send as { func, auth } and passed the allow-list", () => {
    expect(sends.map(({ keys }) => keys)).toEqual([["auth", "func"]]);
    expect([400, 403], JSON.stringify(sends[0]?.body)).not.toContain(sends[0]?.status);
  });
  await test.step("Channels deployed the account and it is on testnet", async () => {
    expect(sends[0]?.status, JSON.stringify(sends[0]?.body)).toBe(200);
    expect(created).toMatchObject({ wallet: { contractId: expect.stringMatching(/^C[A-Z2-7]{55}$/) } });
    // Connecting reads the account's instance entry and its creation transaction from the RPC.
    const connected = await page.evaluate(async (entry) => {
      const wallet: WalletModule = await import(entry);
      return wallet.connectWallet();
    }, WALLET_ENTRY);
    expect({ wallet: connected }).toEqual(created);
    expect(rpcMethods).toContain("getLedgerEntries");
  });
});
