#!/usr/bin/env node
// AC-12: the built web bundle must not contain secrets or the names of server secrets.
// Usage: node scripts/scan-bundle.mjs [dir=web/dist] | --self-test
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FORBIDDEN = {
  "Stellar secret seed": /S[A-Z2-7]{55}/,
  "GAIAN_": /GAIAN_/,
  "SECRET": /SECRET/,
  "CHANNELS": /CHANNELS/,
  "VITE_ name holding KEY or SECRET": /VITE_\w*(KEY|SECRET)/,
};

/** Returns one "file: reason" line per forbidden pattern found under dir. */
function scan(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  if (files.length === 0) throw new Error(`${dir} has no files to scan`);
  return files.flatMap((entry) => {
    const file = join(entry.parentPath, entry.name);
    const text = readFileSync(file, "latin1");
    return Object.entries(FORBIDDEN)
      .filter(([, pattern]) => pattern.test(text))
      .map(([reason]) => `${file}: ${reason}`);
  });
}

function selfTest() {
  const dir = mkdtempSync(join(tmpdir(), "scan-bundle-"));
  try {
    const plant = (text) => {
      writeFileSync(join(dir, "chunk.js"), `const a=1;${text};export{a}`);
      return scan(dir);
    };
    // Built at run time so that this file holds no seed-shaped string itself.
    const seed = `S${"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(2).slice(0, 55)}`;
    const cases = [
      [`const k="${seed}"`, 1],
      ['const u=import.meta.env.VITE_GAIAN_API_KEY', 2],
      ['const n="CHANNELS_API_KEY"', 1],
      ['const n="SETTLEMENT_SECRET"', 1],
      ['const ok="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"', 0],
    ];
    for (const [text, expected] of cases) {
      const hits = plant(text);
      if (hits.length !== expected) {
        throw new Error(`self-test: expected ${expected} hit(s) for ${text}, got ${hits.length}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("scan-bundle self-test: a planted seed and secret names are caught, a public key passes");
}

if (process.argv[2] === "--self-test") {
  selfTest();
} else {
  const dir = process.argv[2] ?? "web/dist";
  const hits = scan(dir);
  if (hits.length > 0) {
    console.error(hits.join("\n"));
    process.exit(1);
  }
  console.log(`scan-bundle: ${dir} is clean`);
}
