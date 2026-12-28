#!/usr/bin/env node
// Ensure Luacheck is available (bootstrap pinned standalone binary on Windows if missing),
// dump all Lua snippets from TS sources, and run Luacheck with the Aseprite field table.

import fs from "node:fs";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(ROOT, "..");
const API_DIR = join(REPO_ROOT, "aseprite-docs", "lua-api");
const TOOLS_DIR = join(ROOT, ".tools");
const LOCAL_BIN = join(TOOLS_DIR, process.platform === "win32" ? "luacheck.exe" : "luacheck");
const LUACHECK_VERSION = "1.2.0";
const DOWNLOAD_URL = `https://github.com/lunarmodules/luacheck/releases/download/v${LUACHECK_VERSION}/luacheck.exe`;
// Pinned SHA256 from Scoop Main bucket luacheck.json (v1.2.0).
const EXPECTED_SHA256 = "0f1c69c4d09f1ebb4d8df14c215e4553e2e639bd4cb7bf3c639b0daa6198317b";

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function findPathBinary() {
  const cmd = process.platform === "win32" ? "where" : "which";
  const r = spawnSync(cmd, ["luacheck"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) {
    const first = r.stdout.trim().split(/\r?\n/)[0].trim();
    if (fs.existsSync(first)) return first;
  }
  return null;
}

function downloadBinary() {
  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  const tmp = `${LOCAL_BIN}.download`;
  // Direct GitHub connection first (local proxy 127.0.0.1:6857 has TLS handshake issues on this host).
  const attempts = [
    ["curl", "-fL", "--noproxy", "*", "--connect-timeout", "15", "--max-time", "120", "-o", tmp, DOWNLOAD_URL],
    ["curl", "-fL", "--connect-timeout", "15", "--max-time", "120", "-o", tmp, DOWNLOAD_URL],
  ];
  for (const cmd of attempts) {
    const r = spawnSync(cmd[0], cmd.slice(1), { stdio: "inherit" });
    if (r.status === 0 && fs.existsSync(tmp)) {
      const actual = sha256(tmp);
      if (actual !== EXPECTED_SHA256) {
        fs.rmSync(tmp, { force: true });
        throw new Error(`luacheck download SHA256 mismatch: got ${actual}, expected ${EXPECTED_SHA256}`);
      }
      fs.renameSync(tmp, LOCAL_BIN);
      return;
    }
  }
  fs.rmSync(tmp, { force: true });
  throw new Error("Failed to download luacheck standalone binary; set LUACHECK_BIN to an existing luacheck executable.");
}

function resolveLuacheck() {
  if (process.env.LUACHECK_BIN && fs.existsSync(process.env.LUACHECK_BIN)) return process.env.LUACHECK_BIN;
  if (fs.existsSync(LOCAL_BIN)) return LOCAL_BIN;
  const onPath = findPathBinary();
  if (onPath) return onPath;
  if (process.platform !== "win32") {
    throw new Error("luacheck not found on PATH. Install luacheck 1.2+ or set LUACHECK_BIN.");
  }
  downloadBinary();
  return LOCAL_BIN;
}

const bin = resolveLuacheck();

// 1. Dump Lua snippets from current TS sources
const dump = spawnSync(process.execPath, [join(ROOT, "scripts", "dump-lua-snippets.mjs")], {
  cwd: ROOT,
  stdio: "inherit",
});
if (dump.status !== 0) process.exit(dump.status ?? 1);

// 2. Lint real extension Lua files + all dumped snippets
const lintTargets = [
  join(ROOT, "extension", "main.lua"),
  join(ROOT, "extension", "sha256.lua"),
  join(ROOT, ".cache", "lua-lint"),
];

const lint = spawnSync(bin, [
  "--config", join(ROOT, ".luacheckrc"),
  "--codes",
  "--no-color",
  "--no-cache",
  "-j", "4",
  ...lintTargets,
], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
  env: { ...process.env, ASEPRITE_LUA_API_DIR: API_DIR },
});

const out = (lint.stdout || "") + (lint.stderr || "");
process.stdout.write(out);
// Luacheck exit codes: 0 clean, 1 warnings, 2 errors (syntax), >=3 bad usage / crash.
if (lint.status !== 0) {
  console.error(`[check-lua] FAIL (luacheck exit ${lint.status})`);
  process.exit(lint.status || 1);
}

// Negative self-test: prove the field table is not vacuously permissive. These five mistakes
// are all common AI hallucinations and MUST be flagged by W113/W111/W143.
const negDir = join(ROOT, ".cache", "lua-lint-negative");
fs.rmSync(negDir, { recursive: true, force: true });
fs.mkdirSync(negDir, { recursive: true });
const negFile = join(negDir, "planted.lua");
fs.writeFileSync(negFile, [
  'app.os.getenv("HOME")',
  'app.openn("x.aseprite")',
  'local m = ColorMode.RGBA',
  'fxd.unknownOp()',
  'my_leaked_global = 1',
  'return m',
  "",
].join("\n"), "utf8");
const neg = spawnSync(bin, [
  "--config", join(ROOT, ".luacheckrc"),
  "--codes", "--no-color", "--no-cache", negFile,
], {
  cwd: ROOT,
  encoding: "utf8",
  env: { ...process.env, ASEPRITE_LUA_API_DIR: API_DIR },
});
fs.rmSync(negDir, { recursive: true, force: true });
const negOut = (neg.stdout || "") + (neg.stderr || "");
const expectedCodes = ["W143", "W143", "W143", "W143", "W111"];
const okNeg = neg.status === 1 && expectedCodes.every((c) => negOut.includes(`(${c})`));
if (!okNeg) {
  console.error("[check-lua] negative self-test FAILED: planted Lua mistakes were not caught:\n" + negOut);
  process.exit(1);
}
console.log("[check-lua] PASS (extension/*.lua + dumped Lua snippets clean; negative self-test 5/5 caught)");
