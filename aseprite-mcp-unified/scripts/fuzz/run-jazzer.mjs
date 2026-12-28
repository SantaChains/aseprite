#!/usr/bin/env node
// Coverage-guided libFuzzer runner for parseBta via Jazzer.js (JS fuzzer with
// native sanitizer-style signal handling). Jazzer is NOT a runtime dependency
// of this repo; install it once outside the package or as an optional dev tool:
//   npm i --no-save @jazzer.js/core
// Usage:
//   node scripts/fuzz/run-jazzer.mjs [--seconds=30] [--jazzer-dir=<dir>] [--work=<dir>]
//   node scripts/fuzz/run-jazzer.mjs --regression=<artifactDir> [--work=<dir>]
// Env: JAZZER_DIR (directory containing node_modules/@jazzer.js/core), JAZZER_BIN.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSeedCorpus } from "./bta-target.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

function argVal(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function findJazzer() {
  const explicitBin = process.env.JAZZER_BIN || argVal("bin", "");
  if (explicitBin && fs.existsSync(explicitBin)) return { kind: "bin", path: explicitBin };
  const searchRoots = [
    argVal("jazzer-dir", ""),
    process.env.JAZZER_DIR || "",
    repoRoot,
    here,
    path.resolve(repoRoot, "../try/research-lab/jazzer"),
    os.tmpdir(),
  ].filter(Boolean);
  for (const root of searchRoots) {
    const entry = path.resolve(root, "node_modules/@jazzer.js/core/dist/cli.js");
    if (fs.existsSync(entry)) return { kind: "node-script", path: entry };
  }
  return null;
}

const target = findJazzer();
if (!target) {
  console.error("Jazzer not found. Install @jazzer.js/core (npm i --no-save @jazzer.js/core) or pass --jazzer-dir=<dir>.");
  process.exit(2);
}

const workDir = path.resolve(argVal("work", "") || fs.mkdtempSync(path.join(os.tmpdir(), "bta-jazzer-")));
const corpusDir = path.join(workDir, "corpus");
const artifactDir = path.join(workDir, "artifacts");
fs.mkdirSync(corpusDir, { recursive: true });
fs.mkdirSync(artifactDir, { recursive: true });

const seeds = buildSeedCorpus();
seeds.forEach((s, i) => fs.writeFileSync(path.join(corpusDir, `seed-${i}.bta`), s));
// Also seed prior crash artifacts (regression-by-corpus).
const extraCorpus = argVal("corpus", "");
if (extraCorpus && fs.existsSync(extraCorpus)) {
  for (const f of fs.readdirSync(extraCorpus)) {
    const src = path.join(extraCorpus, f);
    if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(corpusDir, `prior-${f}`));
  }
}

const regression = argVal("regression", "");
const seconds = Number(argVal("seconds", "30"));
const targetPath = path.resolve(here, "bta-target.mjs");

let args;
if (regression) {
  args = [targetPath, "--sync", "--mode=regression", path.resolve(regression)];
} else {
  args = [
    targetPath,
    "--sync",
    corpusDir,
    "--",
    "-rss_limit_mb=512",
    `-max_total_time=${seconds}`,
    `-artifact_prefix=${artifactDir}${path.sep}`,
  ];
}

const cmd = target.kind === "node-script" ? process.execPath : target.path;
const cmdArgs = target.kind === "node-script" ? [target.path, ...args] : args;

console.log(`[jazzer] work=${workDir}`);
console.log(`[jazzer] ${cmd} ${cmdArgs.join(" ")}`);
const r = spawnSync(cmd, cmdArgs, {
  cwd: workDir,
  stdio: "inherit",
  timeout: (regression ? 120 : seconds + 120) * 1000,
});

const artifacts = fs.readdirSync(artifactDir).filter((f) => f.startsWith("crash-") || f.startsWith("timeout-") || f.startsWith("oom-"));
if (r.error) {
  console.error(`[jazzer] spawn error: ${r.error.message}`);
  process.exit(2);
}
console.log(`[jazzer] exit=${r.status} artifacts=${artifacts.length ? artifacts.join(", ") : "none"}`);
if (process.env.KEEP_FUZZ_WORK !== "1" && r.status === 0 && artifacts.length === 0 && !regression) {
  fs.rmSync(workDir, { recursive: true, force: true });
}
process.exit(r.status ?? 1);
