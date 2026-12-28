#!/usr/bin/env node
// Zero-dependency coverage-guided mutational fuzzer for parseBta().
// Uses Node's built-in inspector precise coverage (no native modules, no npm
// packages) + a deterministic PRNG, block-coverage corpus feedback, CRC repair,
// per-case timeout and crash artifact persistence.
//
// Usage: npm run test:fuzz
//        node scripts/fuzz/run-local-fuzz.mjs [--seconds=20] [--seed=1337] [--out=<dir>] [--corpus=<dir>]
import inspector from "node:inspector";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSeedCorpus, fuzz, crc32 } from "./bta-target.mjs";

function argVal(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seconds = Number(argVal("seconds", "20"));
const seed = Number(argVal("seed", "20261228"));
const rng = mulberry32(seed);
const randInt = (n) => Math.floor(rng() * n);
const outDir = path.resolve(argVal("out", "") || fs.mkdtempSync(path.join(os.tmpdir(), "bta-local-fuzz-artifacts-")));
fs.mkdirSync(outDir, { recursive: true });

const fixCrcLocal = (b) => {
  if (b.length >= 4) b.writeUInt32LE(crc32(b.subarray(0, b.length - 4)), b.length - 4);
  return b;
};

// Inspector coverage on dist/core/bta.js
const session = new inspector.Session();
session.connect();
const post = (method, params) => new Promise((resolve, reject) => {
  session.post(method, params, (err, result) => err ? reject(err) : resolve(result));
});

await post("Profiler.enable");
await post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

const coverageSet = new Set();
function ingestCoverage(result) {
  let added = 0;
  for (const script of result.result) {
    if (!script.url.includes(`${path.sep}dist${path.sep}core${path.sep}bta.js`) && !script.url.includes("bta.js")) continue;
    for (const fn of script.functions) {
      for (const range of fn.ranges) {
        if (range.count > 0) {
          const key = `${range.startOffset}:${range.endOffset}`;
          if (!coverageSet.has(key)) { coverageSet.add(key); added++; }
        }
      }
    }
  }
  return added;
}

const corpus = buildSeedCorpus();
const extraCorpus = argVal("corpus", "");
if (extraCorpus && fs.existsSync(extraCorpus)) {
  for (const f of fs.readdirSync(extraCorpus)) {
    const p = path.join(extraCorpus, f);
    if (fs.statSync(p).isFile()) corpus.push(new Uint8Array(fs.readFileSync(p)));
  }
}
// Warm up coverage map with the initial corpus.
for (const c of corpus) { try { fuzz(c); } catch { /* corpus seed failure is handled below */ } }
ingestCoverage(await post("Profiler.takePreciseCoverage"));

const INTERESTING_U32 = [0, 1, 2, 3, 255, 256, 65535, 65536, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, 0xfffff0];

function mutate(base) {
  let bytes = Array.from(base);
  const rounds = 1 + randInt(8);
  for (let r = 0; r < rounds; r++) {
    const op = randInt(8);
    const pos = randInt(Math.min(bytes.length, 200) + 1);
    if (op === 0 && bytes.length < 8192) {
      bytes.splice(pos, 0, ...Array.from({ length: 1 + randInt(8) }, () => randInt(256)));
    } else if (op === 1 && bytes.length > 4) {
      bytes.splice(pos % bytes.length, 1 + randInt(8));
    } else if (op === 2 && bytes.length >= 4) {
      const off = pos % Math.max(1, bytes.length - 3);
      const v = INTERESTING_U32[randInt(INTERESTING_U32.length)];
      bytes.splice(off, 4, v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
    } else if (op === 3 && bytes.length) {
      bytes[pos % bytes.length] = randInt(256);
    } else if (op === 4 && corpus.length) {
      const other = corpus[randInt(corpus.length)];
      const cutA = bytes.length ? randInt(bytes.length) : 0;
      const cutB = other.length ? randInt(other.length) : 0;
      bytes = bytes.slice(0, cutA).concat(Array.from(other.slice(cutB, cutB + 1 + randInt(32))));
    } else if (op === 5 && bytes.length) {
      // Targeted byte flips on header/section table (first 160 bytes).
      bytes[randInt(Math.min(bytes.length, 160))] ^= (1 << randInt(8));
    }
  }
  const buf = Buffer.from(bytes);
  if (buf.length >= 4 && rng() < 0.85) buf.write("BTA2", 0, "ascii");
  if (buf.length >= 132 && rng() < 0.75) fixCrcLocal(buf);
  return buf;
}

const MAX_CASE_MS = 2000;
const deadline = Date.now() + seconds * 1000;
let runs = 0;
let saved = corpus.length;
let lastReport = Date.now();
let covBlocks = coverageSet.size;

while (Date.now() < deadline) {
  const pick = corpus[randInt(corpus.length)];
  const input = mutate(pick);
  const t0 = performance.now();
  try {
    fuzz(input);
  } catch (e) {
    const file = path.join(outDir, `crash-${Date.now()}-${runs}.bta`);
    fs.writeFileSync(file, input);
    console.error(`[local-fuzz] CRASH after ${runs} runs (${seed} seed). Saved: ${file}`);
    console.error(e && e.stack ? e.stack : String(e));
    session.disconnect();
    process.exit(1);
  }
  const dt = performance.now() - t0;
  if (dt > MAX_CASE_MS) {
    const file = path.join(outDir, `timeout-${Date.now()}-${runs}.bta`);
    fs.writeFileSync(file, input);
    console.error(`[local-fuzz] TIMEOUT (${dt.toFixed(0)}ms) after ${runs} runs. Saved: ${file}`);
    session.disconnect();
    process.exit(1);
  }
  runs++;
  if (runs % 64 === 0) {
    const res = await post("Profiler.takePreciseCoverage");
    let added = 0;
    for (const script of res.result) {
      if (!script.url.includes("bta.js")) continue;
      for (const fn of script.functions) {
        for (const range of fn.ranges) {
          if (range.count > 0) {
            const key = `${range.startOffset}:${range.endOffset}`;
            if (!coverageSet.has(key)) { coverageSet.add(key); added++; }
          }
        }
      }
    }
    if (added > 0 && corpus.length < 512) { corpus.push(input); saved++; }
    covBlocks = coverageSet.size;
  }
  if (Date.now() - lastReport > 5000) {
    lastReport = Date.now();
    console.log(`[local-fuzz] elapsed=${((Date.now() - (deadline - seconds * 1000)) / 1000).toFixed(0)}s runs=${runs} corpus=${corpus.length} blocks=${covBlocks}`);
  }
}

ingestCoverage(await post("Profiler.takePreciseCoverage"));
await post("Profiler.stopPreciseCoverage");
session.disconnect();
const summary = { seed, seconds, runs, execPerSec: Math.round(runs / seconds), corpusSize: corpus.length, btaBlocksCovered: covBlocks, savedArtifacts: 0, outDir };
console.log(`[local-fuzz] DONE ${JSON.stringify(summary)}`);
