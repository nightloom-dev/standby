// The home on this device without ZK (ADR-0005): nothing about it goes on-chain (INV-8), `unlock`
// rests on the watchers' quorum and ignores its proof argument. The radius check here is a hint.
// ponytail: nothing verifies the distance on-chain. packages/zone-proof replaces this module.
import { Buffer } from "buffer";
import type { Home, Ports } from "./ports.ts";

/** Kilometres per degree of latitude: 1 / 8983 µdeg per km (zone-proof.md §2). */
const UDEG_PER_KM = 8983;

export const deviceZone: Ports["zone"] = {
  // 31 bytes: below the field size a later circuit would need (zone-proof.md §6).
  randomSalt: () => BigInt(`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(31))).toString("hex")}`),
  // 32 zero bytes, not a hash of the home: a hash of a coarse location can be brute-forced.
  commitHome: () => new Uint8Array(32),
  inZone: (home, epicentre, radiusKm) => {
    const dLat = home.latE6 - epicentre.latE6;
    // The shorter way round, so that a home by the antimeridian is near a quake across it.
    const across = Math.abs(home.lonE6 - epicentre.lonE6);
    const dLon = Math.min(across, 360e6 - across) * Math.cos((epicentre.latE6 / 1e6) * (Math.PI / 180));
    return Math.hypot(dLat, dLon) <= radiusKm * UDEG_PER_KM;
  },
  // Zero bytes of the lengths the contract's `Proof` has.
  prove: async () => ({ a: new Uint8Array(64), b: new Uint8Array(128), c: new Uint8Array(64) }),
};
