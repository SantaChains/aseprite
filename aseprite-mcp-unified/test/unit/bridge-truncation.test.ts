import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { parseResult } from "../../src/core/result.js";

// Guards the bridge-side output bound (U36) with the real Aseprite Lua runtime:
// the guard must be based on JSON-ENCODED size (the ws server's maxPayload is
// 8 MiB of encoded bytes), keep ok_result's marker line (tail), clamp runaway
// lines, and leave in-budget output byte-for-byte untouched.

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const REPO_ROOT = join(ROOT, "..");
const ASEPRITE_PATH = [
  process.env.ASEPRITE_PATH,
  join(REPO_ROOT, "build-cli", "bin", "aseprite.exe"),
  join(REPO_ROOT, "build-ui", "bin", "aseprite.exe"),
].filter(Boolean).find((p) => existsSync(p as string)) as string | undefined;
if (!ASEPRITE_PATH) {
  console.warn(
    "[bridge-truncation] SKIPPING real-Aseprite test: no ASEPRITE_PATH and no build-{cli,ui}/bin/aseprite.exe found.",
  );
}

const BEGIN = "-- >>> PRINT-OUTPUT BUDGET";
const END = "-- <<< PRINT-OUTPUT BUDGET";
function extractBudgetBlock(src: string): string {
  const a = src.indexOf(BEGIN);
  const b = src.indexOf(END);
  if (a < 0 || b < 0 || b <= a) throw new Error("PRINT-OUTPUT BUDGET block markers missing from extension/main.lua");
  return src.slice(a, b + END.length);
}

const HARNESS = `
local MARK = "__MCP_RESULT__"
local good = MARK .. json.encode({ ok = true, data = { value = 42 } })
local results = {}

local function sameList(a, b)
  if #a ~= #b then return false end
  for i = 1, #a do if a[i] ~= b[i] then return false end end
  return true
end

-- 1) Under budget: identical table (byte-for-byte pass-through).
do
  local lines = { "hello", "world", good }
  local res = boundPrintedLines(lines)
  results.under_budget = sameList(res, lines) and res == lines
end

-- 2) Legitimate large line (~1.5 MB) under budget: untouched.
do
  local big = string.rep("A", 1500 * 1024)
  local lines = { big, good }
  local res = boundPrintedLines(lines)
  results.legit_large_untouched = (res == lines) and res[1] == big and #res == 2
end

-- 3) Many long lines over budget: marker first, tail kept, ok_result last.
do
  local lines = {}
  for i = 1, 1500 do lines[i] = string.rep("x", 8000) end
  lines[#lines + 1] = good
  local res = boundPrintedLines(lines)
  results.flood = {
    marker_first = res[1] == "__MCP_PRINTED_TRUNCATED__",
    last_is_result = res[#res] == good,
    kept = #res,
    encoded = #json.encode({ lines = res }),
  }
end

-- 4) Control-char inflation: raw total ~1.8 MB (would pass a raw-byte budget)
--    but JSON encoding expands each byte to 6 -> > 8 MiB if left unbounded.
do
  local chunk = string.rep(string.char(1), 3000)
  local lines = {}
  for i = 1, 600 do lines[i] = chunk end
  lines[#lines + 1] = good
  local res = boundPrintedLines(lines)
  results.ctrl_flood = {
    marker_first = res[1] == "__MCP_PRINTED_TRUNCATED__",
    last_is_result = res[#res] == good,
    kept = #res,
    encoded = #json.encode({ lines = res }),
  }
end

-- 5) One giant line before the result: clamped, result preserved, no marker.
do
  local huge = string.rep("z", 8 * 1024 * 1024)
  local res = boundPrintedLines({ huge, good })
  local suffix = " ...[line clamped]"
  results.giant_line = {
    count = #res,
    clamped = res[1] ~= nil and res[1]:sub(-#suffix) == suffix,
    last_is_result = res[2] == good,
    encoded = #json.encode({ lines = res }),
  }
end

-- 6) Only one giant line: clamped in place, encoded fits.
do
  local res = boundPrintedLines({ string.rep("q", 7 * 1024 * 1024) })
  local suffix = " ...[line clamped]"
  results.only_giant = {
    count = #res,
    clamped = res[1] ~= nil and res[1]:sub(-#suffix) == suffix,
    encoded = #json.encode({ lines = res }),
  }
end

-- 7) Many tiny lines: per-line JSON quoting/separators count (small budget).
do
  local lines = {}
  for i = 1, 2000 do lines[i] = "a" end
  lines[#lines + 1] = good
  local res = boundPrintedLines(lines, 4096)
  results.tiny_lines = {
    marker_first = res[1] == "__MCP_PRINTED_TRUNCATED__",
    last_is_result = res[#res] == good,
    kept = #res,
    encoded = #json.encode({ lines = res }),
  }
end

-- 8) Truncated output still parses through the real ok_result marker contract.
do
  local lines = {}
  for i = 1, 200 do lines[i] = "noise" .. i end
  lines[#lines + 1] = good
  local res = boundPrintedLines(lines, 512)
  results.parseable = {
    marker_first = res[1] == "__MCP_PRINTED_TRUNCATED__",
    tail = table.concat(res, "\\n"),
  }
end

-- 9) Clamp must not split a UTF-8 multibyte sequence.
do
  local s = string.rep(string.char(0xC3, 0xA9), 200)
  local res = boundPrintedLines({ s }, 160)
  local out = res[1] or ""
  local suffix = " ...[line clamped]"
  local clamped = out:sub(-#suffix) == suffix
  local prefix = clamped and out:sub(1, #out - #suffix) or out
  results.utf8_clamp = {
    count = #res,
    clamped = clamped,
    valid_boundary = clamped and (#prefix % 2 == 0),
    encoded = #json.encode({ lines = res }),
  }
end

local f = assert(io.open("__RESULT_PATH__", "w"))
f:write(json.encode(results))
f:close()
print("TRUNC_DONE")
`;

describe.skipIf(!ASEPRITE_PATH)("bridge _eval output budget (real Aseprite Lua, U36)", () => {
  it("bounds the JSON-encoded reply while preserving the ok_result tail", () => {
    const block = extractBudgetBlock(readFileSync(join(ROOT, "extension", "main.lua"), "utf8"));
    const dir = mkdtempSync(join(tmpdir(), "mcp-trunc-"));
    try {
      const resultPath = join(dir, "results.json").replace(/\\/g, "/");
      const script = block + "\n" + HARNESS.replace("__RESULT_PATH__", resultPath);
      const scriptPath = join(dir, "run.lua");
      writeFileSync(scriptPath, script, "utf-8");
      let out = "";
      try {
        out = execFileSync(ASEPRITE_PATH!, ["-b", "--script", scriptPath], {
          encoding: "utf8",
          timeout: 60000,
          env: { ...process.env, ASEPRITE_USER_FOLDER: dir },
        });
      } catch (err: unknown) {
        const e = err as { stderr?: string; stdout?: string; message?: string };
        throw new Error("Aseprite Lua harness failed: " + (e.stderr || e.stdout || e.message || String(err)));
      }
      expect(out).toContain("TRUNC_DONE");
      const r = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
      const MAXPAYLOAD = 8 * 1024 * 1024;
      const BUDGET = 5 * 1024 * 1024;

      expect(r.under_budget).toBe(true);
      expect(r.legit_large_untouched).toBe(true);

      expect(r.flood.marker_first).toBe(true);
      expect(r.flood.last_is_result).toBe(true);
      expect(r.flood.kept).toBeGreaterThan(1);
      expect(r.flood.encoded).toBeLessThanOrEqual(BUDGET);
      expect(r.flood.encoded).toBeLessThan(MAXPAYLOAD);

      // The exact case a raw-byte budget would pass through and then die on 1009.
      expect(r.ctrl_flood.marker_first).toBe(true);
      expect(r.ctrl_flood.last_is_result).toBe(true);
      expect(r.ctrl_flood.kept).toBeGreaterThan(1);
      expect(r.ctrl_flood.kept).toBeLessThan(601);
      expect(r.ctrl_flood.encoded).toBeLessThanOrEqual(BUDGET);
      expect(r.ctrl_flood.encoded).toBeLessThan(MAXPAYLOAD);

      expect(r.giant_line.count).toBe(2);
      expect(r.giant_line.clamped).toBe(true);
      expect(r.giant_line.last_is_result).toBe(true);
      expect(r.giant_line.encoded).toBeLessThanOrEqual(BUDGET);

      expect(r.only_giant.count).toBe(1);
      expect(r.only_giant.clamped).toBe(true);
      expect(r.only_giant.encoded).toBeLessThanOrEqual(BUDGET);

      expect(r.tiny_lines.marker_first).toBe(true);
      expect(r.tiny_lines.last_is_result).toBe(true);
      expect(r.tiny_lines.encoded).toBeLessThanOrEqual(4096);

      expect(r.parseable.marker_first).toBe(true);
      const parsed = parseResult(r.parseable.tail, "__MCP_RESULT__");
      expect(parsed.ok).toBe(true);
      expect(parsed.data).toEqual({ ok: true, data: { value: 42 } });

      expect(r.utf8_clamp.count).toBe(1);
      expect(r.utf8_clamp.clamped).toBe(true);
      expect(r.utf8_clamp.valid_boundary).toBe(true);
      expect(r.utf8_clamp.encoded).toBeLessThanOrEqual(160);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
