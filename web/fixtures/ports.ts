// Fixture ports: the same `Ports` the production entry wires, answered from a fixture chain and
// feed with a short delay, so loading states show. Writes change the fixture chain, so a click
// through the preview shows its effect on every screen. Only the preview entry and tests import this.
import { type Home, PortError, type Ports } from "../src/ports.ts";
import { createChain, lineState, submit } from "./chain.ts";
import { LINE_CONTRACT, MOM_WALLET, names, prices, REGISTRY_CONTRACT, registryQuake } from "./family.ts";
import { createPay, PHP_PER_USDC } from "./pay.ts";
import { fixtureQuakes, NOW } from "./quakes.ts";
import { fixtureZone, zoneInputs } from "./zone.ts";

const DELAY_MS = 180;
/** A passkey prompt and a confirmed ledger take a moment; long enough for the busy state to show. */
const SIGN_MS = 700;
const DAY_MS = 86_400_000;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function answer<T>(value: () => T, delayMs = DELAY_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(value());
      } catch (cause) {
        reject(cause);
      }
    }, delayMs);
  });
}

/** A new passkey's smart account: a `C…` address no fixture line knows. */
function newContract(): string {
  return `C${[...crypto.getRandomValues(new Uint8Array(55))].map((byte) => BASE32[byte % 32]).join("")}`;
}

/** A fresh device on a fresh fixture chain: the first screen of /mom is "Create wallet". */
export function createFixturePorts(): Ports {
  const chain = createChain();
  const pay = createPay(chain);
  let wallet: string | null = null;
  let home: Home | null = null;
  // The first feed answer has one event still waiting for the registry; every later one has it
  // confirmed. Pressing Refresh therefore shows a confirmation arriving.
  let served = false;
  const signer = (): string => {
    if (wallet === null) throw new PortError("NO_WALLET", "No wallet in this browser");
    return wallet;
  };

  return {
    health: () =>
      answer(() => ({
        network: "testnet" as const,
        latestLedger: 2_418_655,
        line: LINE_CONTRACT,
        quakeRegistry: REGISTRY_CONTRACT,
        settlementUsdc: "0",
      })),
    feed: (days) => {
      const settled = served;
      return answer(() => {
        served = true;
        return fixtureQuakes(settled).filter((quake) => quake.feeds.usgs.timeMs >= NOW - days * DAY_MS);
      });
    },
    rate: (country) => answer(() => ({ country, fiatCurrency: "PHP", exchangeRate: PHP_PER_USDC })),
    payQuote: (request) => answer(() => pay.payQuote(request), 600),
    payOrder: (request) => answer(() => pay.payOrder(request)),
    paySend: (request) => answer(() => pay.paySend(request), 600),
    payStatus: (orderId) => answer(() => pay.payStatus(orderId)),

    line: (lineId) => answer(() => structuredClone(lineState(chain, lineId).line)),
    payers: (lineId) => answer(() => structuredClone(lineState(chain, lineId).payers)),
    ledger: (lineId) => answer(() => structuredClone(lineState(chain, lineId).ledger)),
    spends: (lineId) => answer(() => structuredClone(chain.spends.filter((spend) => spend.lineId === lineId))),
    unlocks: (lineId) => answer(() => structuredClone(lineState(chain, lineId).unlocks)),
    quake: (quakeId) => answer(() => registryQuake(quakeId)),
    // Reflector refreshes every 300 s: the fixture price is always a little over two minutes old.
    fxPrice: (currency) =>
      answer(() => {
        const price = prices[currency];
        return price ? { ...price, timestamp: Math.floor(Date.now() / 1000) - 140 } : null;
      }),
    zoneInputs: (lineId, quakeId) =>
      answer(() => {
        const state = lineState(chain, lineId);
        const quake = registryQuake(quakeId);
        if (state.line.home === null) throw new PortError("NoHome", "The line has no home");
        if (quake === null) throw new PortError("NotConfirmed", `${quakeId} is not confirmed`);
        return zoneInputs(state.line.home, quake, state.line.rule.radiusKm);
      }),
    names: (lineId) => answer(() => (lineId === 1 ? names : {})),
    linesOf: (recipient) =>
      answer(() => chain.lines.filter((state) => state.line.recipient === recipient).map((state) => state.line.lineId)),

    wallet: {
      // The preview's mom is the fixture family's recipient; anyone else gets a new account.
      create: (name) =>
        answer(() => {
          wallet = name === "Mom" ? MOM_WALLET : newContract();
          return { address: wallet };
        }, SIGN_MS),
      connect: () => answer(() => ({ address: signer() })),
      signAndSubmit: (call) => answer(() => submit(chain, signer(), call, Date.now()), SIGN_MS),
    },
    home: {
      load: () => answer(() => home),
      save: (next) =>
        answer(() => {
          home = next;
        }),
    },
    zone: fixtureZone,
  };
}
