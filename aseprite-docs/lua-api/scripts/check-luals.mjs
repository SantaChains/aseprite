// Verify aseprite.d.lua with lua-language-server (LuaLS) CLI in check mode.
// Expects 0 problems (warning or error) on test/usage-spec.lua WITHOUT disabling any diagnostics.
// Usage: node aseprite-docs/lua-api/scripts/check-luals.mjs
// Env: LUA_LANGUAGE_SERVER = absolute path to lua-language-server(.exe)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.resolve(HERE, "..");
const TEST_DIR = path.join(API_DIR, "test");

function findLuaLs() {
  const candidates = [];
  if (process.env.LUA_LANGUAGE_SERVER) candidates.push(process.env.LUA_LANGUAGE_SERVER);
  const names = process.platform === "win32" ? ["lua-language-server.exe", "lua-language-server"] : ["lua-language-server"];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const n of names) candidates.push(path.join(dir, n));
  }
  // Zed auto-installed Lua extension server; version directories move, so
  // discover any nested lua-language-server-* dir instead of pinning a version.
  const zedWork = path.join(os.homedir(), "AppData", "Local", "Zed", "extensions", "work", "lua");
  if (fs.existsSync(zedWork)) {
    for (const entry of fs.readdirSync(zedWork).sort().reverse()) {
      for (const n of names) candidates.push(path.join(zedWork, entry, "bin", n));
      const entryDir = path.join(zedWork, entry);
      let subdirs = [];
      try { subdirs = fs.readdirSync(entryDir).filter((d) => d.startsWith("lua-language-server-")); } catch { /* unreadable entry */ }
      for (const sub of subdirs.sort().reverse()) {
        for (const n of names) candidates.push(path.join(entryDir, sub, "bin", n));
      }
    }
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      const probe = spawnSync(c, ["--version"], { encoding: "utf8" });
      if (!probe.error) return c;
    }
  }
  return null;
}

const bin = findLuaLs();
if (!bin) {
  console.error("[check-luals] lua-language-server not found. Set LUA_LANGUAGE_SERVER env var.");
  process.exit(2);
}

// Remove stale report files so a failed run cannot read old results.
const reportFile = path.join(TEST_DIR, "lua-language-server-report.json");
try { fs.rmSync(reportFile, { force: true }); } catch {}
const logsDir = fs.mkdtempSync(path.join(os.tmpdir(), "luals-check-"));

const res = spawnSync(bin, [
  `--check=${TEST_DIR}`,
  "--checklevel=Warning",
  `--configpath=${path.join(TEST_DIR, ".luarc.json")}`,
  `--logpath=${logsDir}`,
], { encoding: "utf8", timeout: 120000 });

const clean = (s) => String(s || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r+/g, "\n");
const out = clean(res.stdout) + "\n" + clean(res.stderr);
try { fs.rmSync(reportFile, { force: true }); } catch {}
const diagLines = out.split("\n").filter((l) => /\[Warning\]|\[Error\]|\[Information\]|Found \d+ problems|Diagnosis complete/.test(l));

try { fs.rmSync(logsDir, { recursive: true, force: true }); } catch {}

if (res.status !== 0 || diagLines.some((l) => /\[Warning\]|\[Error\]/.test(l))) {
  console.error(`[check-luals] FAIL (status=${res.status}) using ${bin}`);
  console.error(diagLines.join("\n") || out.slice(-3000));
  process.exit(1);
}

console.log(`[check-luals] PASS (0 problems in aseprite.d.lua + usage-spec.lua) via ${bin}`);
