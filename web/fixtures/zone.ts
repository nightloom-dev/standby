// The fixture prover (zone-proof.md §6): the distance check is the circuit's own inequality,
// the commitment is a stand-in hash, and a "proof" is random bytes after a pause as long as a
// phone's. Nothing here is cryptography.
import type { Home, Ports, ZoneProof } from "../src/ports.ts";

const PROVE_MS = 1200;
/** µdeg per km (zone-proof.md §2). */
const UDEG_PER_KM = 8983n;

/** `cosK`: cos of the epicentre's whole latitude, × 1000 (zone-proof.md §2). */
const cosK = (latE6: number): bigint => BigInt(Math.round(Math.cos((Math.round(Math.abs(latE6) / 1e6) * Math.PI) / 180) * 1000));

/** 32 bytes from FNV-1a over the home: stable for one home and salt, different for another salt. */
function commitHome(home: Home): Uint8Array {
  const text = `${home.latE6},${home.lonE6},${home.salt}`;
  const bytes = new Uint8Array(32);
  for (let word = 0; word < 8; word += 1) {
    let hash = 0x811c9dc5 ^ word;
    for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
    new DataView(bytes.buffer).setUint32(word * 4, hash >>> 0);
  }
  return bytes;
}

export const fixtureZone: Ports["zone"] = {
  randomSalt: () => BigInt(`0x${[...crypto.getRandomValues(new Uint8Array(31))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`),
  commitHome,
  // (dLat·1000)² + (dLon·cosK)² ≤ (radius·1000)², in µdeg (zone-proof.md §1).
  inZone: (home, epicentre, radiusKm) => {
    const dLat = BigInt(home.latE6 - epicentre.latE6) * 1000n;
    const dLon = BigInt(home.lonE6 - epicentre.lonE6) * cosK(epicentre.latE6);
    const radius = BigInt(radiusKm) * UDEG_PER_KM * 1000n;
    return dLat * dLat + dLon * dLon <= radius * radius;
  },
  prove: () =>
    new Promise<ZoneProof>((resolve) =>
      setTimeout(
        () => resolve({ a: crypto.getRandomValues(new Uint8Array(64)), b: crypto.getRandomValues(new Uint8Array(128)), c: crypto.getRandomValues(new Uint8Array(64)) }),
        PROVE_MS,
      ),
    ),
};

/** `line.zone_inputs`: [commitment, lat0, lon0, cosK, radius] for a home commitment and an epicentre. */
export function zoneInputs(commitment: string, epicentre: { latE6: number; lonE6: number }, radiusKm: number): bigint[] {
  return [BigInt(`0x${commitment}`), BigInt(epicentre.latE6), BigInt(epicentre.lonE6), cosK(epicentre.latE6), BigInt(radiusKm) * UDEG_PER_KM];
}
