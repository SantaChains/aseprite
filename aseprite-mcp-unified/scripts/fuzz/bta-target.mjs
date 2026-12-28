// Shared fuzz target for BTA v2 parsing (used by both Jazzer and run-local-fuzz.mjs).
//
// Contract under test: arbitrary bytes fed to parseBta() must either return a
// structurally valid BtaSprite or throw a plain `Error` with a bounded message.
// Leaked TypeError/RangeError (boundary check bugs) or process-level OOM/timeout
// are robustness defects. By default the harness recomputes the CRC32 trailer
// so mutations are not stopped at the integrity gate (set BTA_FUZZ_RAW=1 to
// exercise the gate itself).
import { readFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const distBta = path.resolve(here, "../../dist/core/bta.js");

export const { packBta, parseBta } = await import(pathToFileURL(distBta).href);

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

export function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

export function fixCrc(b) {
  if (b.length < 4) return b;
  // BTA2 layout: CRC32 is the trailing 4 bytes of the file.
  b.writeUInt32LE(crc32(b.subarray(0, b.length - 4)), b.length - 4);
  return b;
}

export function fuzz(data) {
  const buf = Buffer.from(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
  if (process.env.BTA_FUZZ_RAW !== "1") fixCrc(buf);
  try {
    parseBta(buf);
  } catch (e) {
    if (e && e.constructor === Error && typeof e.message === "string" && e.message.length < 10000) return;
    throw e;
  }
}

export function buildSeedCorpus() {
  const solid = (w, h, seed) => {
    const b = Buffer.alloc(w * h * 4);
    for (let i = 0; i < b.length; i++) b[i] = (i * 31 + seed) & 0xff;
    return b;
  };
  const seeds = [];
  seeds.push(packBta({
    width: 4, height: 4,
    images: [{ width: 2, height: 2, rgba: solid(2, 2, 7) }],
    layers: [{ name: "L0", visible: true, blendMode: 0, opacity: 255 }],
    frames: [{ durationMs: 100, imageIndex: [0] }],
    tags: [{ name: "idle", from: 1, to: 1, direction: 0 }],
  }));
  seeds.push(packBta({
    width: 16, height: 16,
    images: [
      { width: 4, height: 4, rgba: solid(4, 4, 11) },
      { width: 2, height: 8, rgba: solid(2, 8, 23) },
    ],
    layers: [
      { name: "bg", visible: true, blendMode: 0, opacity: 255 },
      { name: "fg", visible: false, blendMode: 3, opacity: 128 },
      { name: "fx", visible: true, blendMode: 1, opacity: 200 },
    ],
    frames: [
      { durationMs: 80, imageIndex: [0, 1, 0xffffffff] },
      { durationMs: 120, imageIndex: [1, 0xffffffff, 1] },
    ],
    tags: [{ name: "walk", from: 1, to: 2, direction: 2 }, { name: "hit", from: 2, to: 2, direction: 1 }],
  }));
  seeds.push(packBta({
    width: 1, height: 1, images: [],
    layers: [], frames: [], tags: [],
  }));
  return seeds;
}

// Direct CLI: node bta-target.mjs <file.bta>   -> run one file and report.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href && process.argv[2]) {
  const data = readFileSync(process.argv[2]);
  fuzz(data);
  process.stdout.write("ok\n");
}
